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
const MAX_COMPLETION_TOKENS = 100000

type BookTop = { bestAsk: number | null }

function finiteNumber(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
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

function rawResponseText(response: OpenAI.Chat.Completions.ChatCompletion) {
  const content = response.choices[0]?.message?.content
  if (typeof content === 'string' && content.trim()) return content

  // DeepSeek 的 OpenAI 兼容响应偶尔会把内容放在非标准字段中，或返回空 content。
  // 此处保留整条 message，而不是把“空 content”误当成没有 RAW 数据。
  return JSON.stringify({
    id: response.id,
    model: response.model,
    choices: response.choices.map((choice) => ({
      index: choice.index,
      finish_reason: choice.finish_reason,
      message: choice.message,
    })),
    usage: response.usage,
  }, null, 2)
}

function objectValue(value: unknown) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function textValue(...values: unknown[]) {
  return values.find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() ?? ''
}

function decisionAction(value: unknown): WeatherMarketDecisionResult['decision']['action'] | null {
  if (value === 'TRADE' || value === '交易') return 'TRADE'
  if (value === 'WATCH' || value === '观察') return 'WATCH'
  if (value === 'NO_TRADE' || value === '不交易' || value === 'NO TRADE') return 'NO_TRADE'
  return null
}

function decisionConfidence(value: unknown): WeatherMarketDecisionResult['decision']['confidence'] {
  if (value === 'high' || value === 'medium' || value === 'low') return value
  return 'low'
}

function incorrectlyClaimsMissingData(result: WeatherMarketDecisionResult, inputCounts: WeatherMarketDecisionResult['inputCounts']) {
  if (!inputCounts.metar || !inputCounts.taf || !inputCounts.nwp) return false
  // 只处理“明明三类数据都已提供，却声称缺少它们”的自相矛盾；不判断气象结论本身。
  return /(?:缺少|没有|未提供|不足).{0,24}(?:METAR|TAF|NWP)|(?:METAR|TAF|NWP).{0,24}(?:缺少|没有|未提供|不足)/i.test(result.decision.summary)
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
  // 新模板只要求 action 和 summary。兼容旧嵌套字段，避免模型少给一个展示字段就整次降级为“格式无效”。
  const decision = objectValue(parsed.decision) ?? parsed
  const weather = objectValue(parsed.weatherView)
  const market = objectValue(parsed.marketView)
  const action = decisionAction(decision.action)
  if (!action) return null
  const opportunity = objectValue(parsed.trade) ?? objectValue(parsed.opportunity) ?? objectValue(market?.opportunity)
  const side = opportunity?.side
  return {
    decision: {
      action,
      confidence: decisionConfidence(decision.confidence),
      summary: textValue(decision.summary, decision.reason, parsed.summary, weather?.summary, market?.summary),
      recheckWhen: textValue(decision.recheckWhen, parsed.recheckWhen),
    },
    trade: opportunity && (side === 'YES' || side === 'NO') ? {
      bucket: textValue(opportunity.bucket),
      side,
      buyPriceCents: finiteNumber(opportunity.buyPriceCents),
      reason: textValue(opportunity.reason),
    } : null,
    analyzedAt: new Date().toISOString(),
    modelName,
    source: 'llm',
    inputCounts,
  }
}

function unavailableResult(reason: string, modelName: string, inputCounts: WeatherMarketDecisionResult['inputCounts']): WeatherMarketDecisionResult {
  return {
    decision: {
      action: 'NO_TRADE',
      confidence: 'low',
      summary: reason,
      recheckWhen: '数据完整或模型恢复后重新请求',
    },
    trade: null,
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
      action: 'TRADE | WATCH | NO_TRADE',
      confidence: 'high | medium | low',
      summary: '一句中文结论，说明为什么交易、观察或不交易',
      trade: '仅 action=TRADE 时提供 {bucket, side=YES|NO, buyPriceCents=number|null, reason}；否则必须为 null',
      recheckWhen: '可选；下一次应检查的天气或盘口变化，没有则空字符串',
    },
    airport: {
      city: city.nameCn || city.nameEn,
      cityEn: city.nameEn,
      icao: city.airportCode,
      timezone: city.timezone,
      latitude: city.latitude,
      longitude: city.longitude,
    },
    input_status: {
      metar_records: inputCounts.metar,
      taf_records: inputCounts.taf,
      nwp_models: inputCounts.nwp,
      market_buckets: inputCounts.market,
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
        'input_status 是本次实际已提供的数据条数。某类条数大于 0 时，必须视为该类数据已经提供并据其判断；不得声称缺少该类数据。只有条数为 0 时才可说明该类输入缺失。',
        '先判断最高温的合理分布，再比较页面概率与 Buy Yes/Buy No 价格寻找错价。不同机场必须结合其位置、海陆风、地形、季节和当前当地时间分别判断。',
        '不要把高露点、某个风向或单一 NWP 当成绝对物理边界，不要使用“必然、近乎100%、不可能”等无法由输入证明的表述。',
        '只给出一个最值得关注的盘口；没有足够优势时必须选择 WATCH 或 NO_TRADE，不要强行交易，不给仓位比例。',
        'market_snapshot 中 displayed_probability_pct 是页面显示概率，buy_yes_cents 和 buy_no_cents 是当前买入价格；缺失价格不得推算。',
        '返回严格符合 output_schema 的 JSON object，不要 Markdown 或额外文字。字段名必须完全使用 action、confidence、summary、trade、recheckWhen。',
        '示例：{"action":"NO_TRADE","confidence":"low","summary":"当前信息不足以确认存在可交易的错价。","trade":null,"recheckWhen":"下一份 METAR 或盘口价格变化后复查"}',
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
    requestJson: JSON.stringify({ model: provider?.model ?? null, temperature: 0, max_tokens: MAX_COMPLETION_TOKENS, response_format: { type: 'json_object' }, prompt_payload: payload }),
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
    let response = await client.chat.completions.create({
      model: provider.model,
      temperature: 0,
      max_tokens: MAX_COMPLETION_TOKENS,
      response_format: { type: 'json_object' },
      messages,
    })
    let responseText = rawResponseText(response)
    let parsed = parseJsonObject(responseText)
    let result = parsed ? parseResult(parsed, response.model || modelName, inputCounts) : null
    if (result && incorrectlyClaimsMissingData(result, inputCounts)) {
      const correction = await client.chat.completions.create({
        model: provider.model,
        temperature: 0,
        max_tokens: MAX_COMPLETION_TOKENS,
        response_format: { type: 'json_object' },
        messages: [
          ...messages,
          { role: 'assistant' as const, content: responseText },
          { role: 'user' as const, content: `校正：input_status 明确显示本次已提供 METAR ${inputCounts.metar} 条、TAF ${inputCounts.taf} 条、NWP ${inputCounts.nwp} 个模型。请直接基于这些输入重新给出 JSON 结论；不要再称这些数据缺失。` },
        ],
      })
      const correctionText = rawResponseText(correction)
      const correctionParsed = parseJsonObject(correctionText)
      const correctionResult = correctionParsed ? parseResult(correctionParsed, correction.model || modelName, inputCounts) : null
      if (correctionResult) {
        response = correction
        responseText = correctionText
        parsed = correctionParsed
        result = correctionResult
      }
    }
    const reachedOutputLimit = response.choices[0]?.finish_reason === 'length'
    const failureReason = reachedOutputLimit
      ? 'DeepSeek 推理达到输出上限，尚未生成最终结论。'
      : 'DeepSeek 返回格式无效，本次不交易。'
    const finalResult = result ?? unavailableResult(failureReason, response.model || modelName, inputCounts)
    llmInteractionRepository.save({
      ...baseLog,
      modelName: response.model || modelName,
      responseText,
      parsedJson: JSON.stringify(finalResult),
      status: result ? 'success' : 'error',
      error: result ? null : reachedOutputLimit ? 'DeepSeek response ended because max_tokens was reached before final content.' : 'DeepSeek returned an invalid market decision schema.',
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
