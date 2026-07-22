import OpenAI from 'openai'
import { randomUUID } from 'crypto'

import { agentConfig } from '@/agent/config'
import type { City } from '@/app/weatherlist/types'
import { llmInteractionRepository } from '@/database/repositories/llm-interaction-repository'
import type {
  WeatherMarketDecisionResult,
  WeatherMarketLine,
  WeatherMarketMetarInput,
  WeatherMarketNwpInput,
  WeatherMarketTafInput,
} from '@/services/weather-analysis/weather-market-decision-types'

const FEATURE_KEY = 'weather_analysis.market_decision'
const TEMPLATE_KEY = 'weather_market_decision'
const TEMPLATE_VERSION = 'template-3'

type BookTop = { bestAsk: number | null }

function finiteNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function stringArray(value: unknown) {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, 5)
}

function parseJsonObject(content: string) {
  try {
    const parsed = JSON.parse(content.trim())
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch {
    const match = content.match(/\{[\s\S]*\}/)
    if (!match) return null
    try {
      const parsed = JSON.parse(match[0])
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
    } catch {
      return null
    }
  }
}

async function fetchBestAsk(assetId: string | null | undefined): Promise<BookTop> {
  if (!assetId) return { bestAsk: null }
  try {
    const response = await fetch(`https://clob.polymarket.com/book?token_id=${encodeURIComponent(assetId)}`, { cache: 'no-store' })
    if (!response.ok) return { bestAsk: null }
    const payload = await response.json() as { asks?: Array<{ price?: string | number }> }
    const prices = (payload.asks ?? [])
      .map((level) => finiteNumber(level.price))
      .filter((price): price is number => price !== null)
      .sort((left, right) => left - right)
    return { bestAsk: prices[0] ?? null }
  } catch {
    return { bestAsk: null }
  }
}

async function buildMarketSnapshot(lines: WeatherMarketLine[]) {
  const rows = await Promise.all(lines.map(async (line) => {
    const [yesBook, noBook] = await Promise.all([
      fetchBestAsk(line.yesAssetId),
      fetchBestAsk(line.noAssetId),
    ])
    const toDisplayUnit = (value: number | null | undefined) => value == null ? null : Number((value * 100).toFixed(2))
    return {
      temperature_bucket: line.label,
      displayed_probability_pct: toDisplayUnit(line.yesPrice),
      buy_yes_cents: toDisplayUnit(yesBook.bestAsk ?? line.yesBestAsk),
      buy_no_cents: toDisplayUnit(noBook.bestAsk),
      volume_usd: line.volume ?? null,
    }
  }))
  return {
    title: lines.find((line) => line.eventTitle)?.eventTitle ?? 'Daily highest temperature',
    rows,
  }
}

function parseResult(parsed: Record<string, unknown>, modelName: string, inputCounts: WeatherMarketDecisionResult['inputCounts']): WeatherMarketDecisionResult | null {
  const weather = typeof parsed.weatherView === 'object' && parsed.weatherView !== null && !Array.isArray(parsed.weatherView)
    ? parsed.weatherView as Record<string, unknown>
    : null
  const market = typeof parsed.marketView === 'object' && parsed.marketView !== null && !Array.isArray(parsed.marketView)
    ? parsed.marketView as Record<string, unknown>
    : null
  const decision = typeof parsed.decision === 'object' && parsed.decision !== null && !Array.isArray(parsed.decision)
    ? parsed.decision as Record<string, unknown>
    : null
  if (!weather || !market || !decision) return null

  const range = Array.isArray(weather.expectedPeakRangeC) ? weather.expectedPeakRangeC : []
  const opportunity = typeof market.opportunity === 'object' && market.opportunity !== null && !Array.isArray(market.opportunity)
    ? market.opportunity as Record<string, unknown>
    : null
  const side = opportunity?.side
  const action = decision.action
  const confidence = decision.confidence
  return {
    weatherView: {
      summary: typeof weather.summary === 'string' ? weather.summary : '',
      expectedPeakRangeC: [finiteNumber(range[0]), finiteNumber(range[1])],
      likelyBuckets: stringArray(weather.likelyBuckets),
      keyEvidence: stringArray(weather.keyEvidence),
      mainUncertainties: stringArray(weather.mainUncertainties),
    },
    marketView: {
      summary: typeof market.summary === 'string' ? market.summary : '',
      opportunity: opportunity && (side === 'YES' || side === 'NO')
        ? {
          bucket: typeof opportunity.bucket === 'string' ? opportunity.bucket : '',
          side,
          buyPriceCents: finiteNumber(opportunity.buyPriceCents),
          reason: typeof opportunity.reason === 'string' ? opportunity.reason : '',
        }
        : null,
    },
    decision: {
      action: action === 'TRADE' || action === 'WATCH' || action === 'NO_TRADE' ? action : 'NO_TRADE',
      confidence: confidence === 'high' || confidence === 'medium' || confidence === 'low' ? confidence : 'low',
      reason: typeof decision.reason === 'string' ? decision.reason : '',
      recheckWhen: typeof decision.recheckWhen === 'string' ? decision.recheckWhen : '',
    },
    analyzedAt: new Date().toISOString(),
    modelName,
    source: 'llm',
    inputCounts,
  }
}

function unavailableResult(reason: string, modelName: string, inputCounts: WeatherMarketDecisionResult['inputCounts']): WeatherMarketDecisionResult {
  return {
    weatherView: {
      summary: '本次没有形成有效的机场最高温判断。',
      expectedPeakRangeC: [null, null],
      likelyBuckets: [],
      keyEvidence: [],
      mainUncertainties: [reason],
    },
    marketView: { summary: '没有可验证的错价结论。', opportunity: null },
    decision: {
      action: 'NO_TRADE',
      confidence: 'low',
      reason,
      recheckWhen: '数据完整或模型恢复后重新请求',
    },
    analyzedAt: new Date().toISOString(),
    modelName,
    source: 'fallback',
    inputCounts,
  }
}

export async function runWeatherMarketDecision(
  city: City,
  input: {
    metarRows: WeatherMarketMetarInput[]
    tafRows: WeatherMarketTafInput[]
    nwpModels: WeatherMarketNwpInput[]
    marketLines: WeatherMarketLine[]
  },
): Promise<WeatherMarketDecisionResult> {
  const marketSnapshot = await buildMarketSnapshot(input.marketLines)
  const inputCounts = {
    metar: input.metarRows.length,
    taf: input.tafRows.length,
    nwp: input.nwpModels.length,
    market: marketSnapshot.rows.length,
  }
  const payload = {
    task: '判断指定机场当日最高温的合理分布，并检查当前温度盘口是否存在值得交易的错价',
    output_schema: {
      weatherView: '对象：summary, expectedPeakRangeC=[number|null,number|null], likelyBuckets=string[], keyEvidence=string[], mainUncertainties=string[]',
      marketView: '对象：summary, opportunity=null 或 {bucket, side=YES|NO, buyPriceCents, reason}',
      decision: '对象：action=TRADE|WATCH|NO_TRADE, confidence=high|medium|low, reason, recheckWhen',
    },
    airport: {
      city: city.nameCn || city.nameEn,
      cityEn: city.nameEn,
      icao: city.airportCode,
      timezone: city.timezone,
      latitude: city.latitude,
      longitude: city.longitude,
    },
    metar: input.metarRows,
    taf: input.tafRows,
    nwp: input.nwpModels,
    market_snapshot: marketSnapshot,
  }
  const messages = [
    {
      role: 'system' as const,
      content: [
        '你是机场当日最高温预测市场分析员。',
        '只根据本次提供的具体机场、当天 METAR 序列、TAF、NWP 逐小时路径和页面盘口作判断；不要进行历史相似日类比。',
        '先判断最高温的合理分布，再比较页面概率与 Buy Yes/Buy No 价格寻找错价。不同机场必须结合其位置、海陆风、地形、季节和当前当地时间分别判断。',
        '不要把高露点、某个风向或单一 NWP 当成绝对物理边界，不要使用“必然、近乎100%、不可能”等无法由输入证明的表述。',
        '只给出一个最值得关注的盘口；没有足够优势时必须选择 WATCH 或 NO_TRADE，不要强行交易，不给仓位比例。',
        'market_snapshot 中 displayed_probability_pct 是页面显示概率，buy_yes_cents 和 buy_no_cents 是当前买入价格；缺失价格不得推算。',
        '返回严格符合 output_schema 的 JSON object，不要 Markdown 或额外文字。',
      ].join('\n'),
    },
    { role: 'user' as const, content: JSON.stringify(payload) },
  ]

  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  const modelName = provider?.model ?? 'deepseek-unavailable'
  const traceId = randomUUID()
  const baseLog = {
    traceId,
    featureKey: FEATURE_KEY,
    templateKey: TEMPLATE_KEY,
    templateVersion: TEMPLATE_VERSION,
    templateVariant: 'airport-weather-market-decision',
    runGroup: traceId,
    provider: 'DEEPSEEK_OFFICIAL',
    modelName,
    cityId: city.id,
    cityName: city.nameCn || city.nameEn,
    stationIcao: city.airportCode,
    requestJson: JSON.stringify({ model: provider?.model ?? null, temperature: 0, max_tokens: 1200, response_format: { type: 'json_object' }, prompt_payload: payload }),
    messagesJson: JSON.stringify(messages),
    metadataJson: JSON.stringify(inputCounts),
  }

  if (!provider?.apiKey || !provider.model) {
    const fallback = unavailableResult('DeepSeek 尚未配置，本次不交易。', modelName, inputCounts)
    llmInteractionRepository.save({ ...baseLog, parsedJson: JSON.stringify(fallback), status: 'skipped', error: 'DEEPSEEK_OFFICIAL is not configured.' })
    return fallback
  }

  const startedAt = Date.now()
  try {
    const client = new OpenAI({ apiKey: provider.apiKey, baseURL: provider.baseURL })
    const response = await client.chat.completions.create({
      model: provider.model,
      temperature: 0,
      max_tokens: 1200,
      response_format: { type: 'json_object' },
      messages,
    })
    const responseText = response.choices[0]?.message?.content ?? ''
    const parsed = parseJsonObject(responseText)
    const result = parsed ? parseResult(parsed, response.model || modelName, inputCounts) : null
    const finalResult = result ?? unavailableResult('DeepSeek 返回格式无效，本次不交易。', response.model || modelName, inputCounts)
    llmInteractionRepository.save({
      ...baseLog,
      modelName: response.model || modelName,
      responseText,
      parsedJson: JSON.stringify(finalResult),
      status: result ? 'success' : 'error',
      error: result ? null : 'DeepSeek returned an invalid market decision schema.',
      durationMs: Date.now() - startedAt,
      promptTokens: response.usage?.prompt_tokens ?? null,
      completionTokens: response.usage?.completion_tokens ?? null,
      totalTokens: response.usage?.total_tokens ?? null,
    })
    return finalResult
  } catch (error) {
    const reason = `T3 调用失败：${error instanceof Error ? error.message : String(error)}`
    const fallback = unavailableResult(reason, modelName, inputCounts)
    llmInteractionRepository.save({
      ...baseLog,
      parsedJson: JSON.stringify(fallback),
      status: 'error',
      error: reason,
      durationMs: Date.now() - startedAt,
    })
    return fallback
  }
}
