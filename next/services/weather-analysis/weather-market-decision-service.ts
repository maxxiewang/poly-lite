import OpenAI from 'openai'
import { randomUUID } from 'crypto'

import { agentConfig } from '@/agent/config'
import type { City } from '@/app/weatherlist/types'
import { llmInteractionRepository } from '@/database/repositories/llm-interaction-repository'
import type {
  WeatherMarketDecisionResult,
  WeatherMarketLine,
  WeatherMarketNwpInput,
} from '@/services/weather-analysis/weather-market-decision-types'

const MAX_COMPLETION_TOKENS = 100000

type BookTop = { bestAsk: number | null }

type LlmProvider = {
  name: string
  baseURL: string
  model: string
  apiKey?: string
}

type DecisionProfile = {
  featureKey: string
  templateKey: string
  templateVersion: string
  templateVariant: string
  provider: LlmProvider
  providerName: string
  fallbackName: string
  useJsonResponseFormat: boolean
  maxTokens: number
}

const DEEPSEEK_PROFILE: DecisionProfile = {
  featureKey: 'weather_analysis.market_decision',
  templateKey: 'weather_market_decision',
  templateVersion: 'template-4',
  templateVariant: 'airport-weather-market-decision-deepseek',
  provider: agentConfig.llm.DEEPSEEK_OFFICIAL,
  providerName: 'DEEPSEEK_OFFICIAL',
  fallbackName: 'DeepSeek',
  useJsonResponseFormat: true,
  maxTokens: MAX_COMPLETION_TOKENS,
}

const GEMINI_PROFILE: DecisionProfile = {
  featureKey: 'weather_analysis.market_gemini_decision',
  templateKey: 'weather_market_gemini_decision',
  templateVersion: 'template-4-gemini',
  templateVariant: 'airport-weather-market-decision-gemini',
  provider: agentConfig.llm.CCAPI_GEMINI_FLASH_LITE,
  providerName: 'CCAPI_GEMINI_FLASH_LITE',
  fallbackName: 'Gemini',
  // CC API 文档只保证 Chat Completions 兼容；Gemini 先以 Prompt 约束 JSON，避免依赖 response_format 支持。
  useJsonResponseFormat: false,
  maxTokens: MAX_COMPLETION_TOKENS,
}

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

function textList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : []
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

function parseResult(
  parsed: Record<string, unknown>,
  modelName: string,
  inputCounts: WeatherMarketDecisionResult['inputCounts'],
  marketRows: Array<{ temperature_bucket: string; buy_yes_cents: number | null; buy_no_cents: number | null }>,
): WeatherMarketDecisionResult | null {
  // 新模板只要求 action 和 summary。兼容旧嵌套字段，避免模型少给一个展示字段就整次降级为“格式无效”。
  const decision = objectValue(parsed.decision) ?? parsed
  const weather = objectValue(parsed.weatherView)
  const market = objectValue(parsed.marketView)
  const analysis = objectValue(parsed.analysis)
  const action = decisionAction(decision.action)
  if (!action) return null
  const opportunity = objectValue(parsed.trade) ?? objectValue(parsed.opportunity) ?? objectValue(market?.opportunity)
  const side = opportunity?.side
  const range = Array.isArray(analysis?.expectedPeakRangeC) ? analysis.expectedPeakRangeC : Array.isArray(weather?.expectedPeakRangeC) ? weather.expectedPeakRangeC : []
  const tradeBucket = textValue(opportunity?.bucket)
  const tradePriceCents = finiteNumber(opportunity?.buyPriceCents)
  const quotedPriceCents = side === 'YES'
    ? marketRows.find((row) => row.temperature_bucket === tradeBucket)?.buy_yes_cents
    : side === 'NO'
      ? marketRows.find((row) => row.temperature_bucket === tradeBucket)?.buy_no_cents
      : null
  const validTrade = action === 'TRADE' &&
    (side === 'YES' || side === 'NO') &&
    tradeBucket.length > 0 &&
    tradePriceCents !== null &&
    quotedPriceCents !== null &&
    tradePriceCents === quotedPriceCents
  if (action === 'TRADE' && !validTrade) return null
  if (action !== 'TRADE' && parsed.trade != null) return null
  return {
    analysis: {
      weatherSummary: textValue(analysis?.weatherSummary, weather?.summary),
      expectedPeakRangeC: [finiteNumber(range[0]), finiteNumber(range[1])],
      likelyBuckets: textList(analysis?.likelyBuckets ?? weather?.likelyBuckets),
      marketSummary: textValue(analysis?.marketSummary, market?.summary),
      keyEvidence: textList(analysis?.keyEvidence ?? weather?.keyEvidence),
      risks: textList(analysis?.risks ?? weather?.mainUncertainties),
    },
    decision: {
      action,
      confidence: decisionConfidence(decision.confidence),
      summary: textValue(decision.summary, decision.reason, parsed.summary, weather?.summary, market?.summary),
      recheckWhen: textValue(decision.recheckWhen, parsed.recheckWhen),
    },
    trade: validTrade ? {
      bucket: tradeBucket,
      side,
      buyPriceCents: tradePriceCents,
      reason: textValue(opportunity?.reason),
    } : null,
    analyzedAt: new Date().toISOString(),
    modelName,
    source: 'llm',
    inputCounts,
  }
}

function unavailableResult(reason: string, modelName: string, inputCounts: WeatherMarketDecisionResult['inputCounts']): WeatherMarketDecisionResult {
  return {
    analysis: {
      weatherSummary: '',
      expectedPeakRangeC: [null, null],
      likelyBuckets: [],
      marketSummary: '',
      keyEvidence: [],
      risks: [],
    },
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

async function runWeatherMarketDecisionForProfile(
  city: City,
  input: {
    metarRaw: string[]
    tafRaw: string[]
    nwpData: WeatherMarketNwpInput[]
    marketLines: WeatherMarketLine[]
  },
  profile: DecisionProfile,
): Promise<WeatherMarketDecisionResult> {
  const marketSnapshot = await buildMarketSnapshot(input.marketLines)
  const inputCounts = {
    metar: input.metarRaw.length,
    taf: input.tafRaw.length,
    nwp: input.nwpData.length,
    market: marketSnapshot.rows.length,
  }
  const payload = {
    task: '判断指定机场当日最高温的合理分布，并检查当前温度盘口是否存在值得交易的错价',
    output_schema: {
      analysis: '必须首先输出对象：weatherSummary, expectedPeakRangeC=[number|null,number|null], likelyBuckets=string[], marketSummary, keyEvidence=string[], risks=string[]；keyEvidence 按“本地时间对齐、实况与预报核验、模型/峰值判断、可成交盘口比较”的顺序给出 3–6 条简短且可核验的事实。不得输出逐步思维链或未提供数据的推断。',
      action: 'TRADE | WATCH | NO_TRADE',
      confidence: 'high | medium | low',
      summary: '中文决策结论，说明为什么交易、观察或不交易',
      trade: '仅 action=TRADE 时提供 {bucket, side=YES|NO, buyPriceCents=number|null, reason}；否则必须为 null',
      recheckWhen: '可选；下一次应检查的天气或盘口变化，没有则空字符串',
    },
    cityData: [
      `城市=${city.nameCn || city.nameEn} (${city.nameEn})`,
      `国家=${city.country || city.countryEn}`,
      `机场=${city.airportName || '--'}`,
      `ICAO=${city.airportCode || '--'}`,
      `时区=${city.timezone} (${city.utcOffset})`,
      `坐标=${city.latitude ?? '--'}, ${city.longitude ?? '--'}`,
    ].join('，'),
    metarRaw: input.metarRaw.filter((report) => report.trim().length > 0),
    tafRaw: input.tafRaw.filter((report) => report.trim().length > 0),
    nwpData: input.nwpData,
    marketData: marketSnapshot,
  }
  const messages = [
    {
      role: 'system' as const,
      content: [
        '你是机场当日最高温预测市场分析员。',
        '只根据本次提供的具体机场、当天 METAR 原始序列、TAF 原始报文、NWP 逐小时路径和页面盘口作判断；不要进行历史相似日类比。',
        '时间对齐（必须先做）：METAR 与 TAF 中的 Z 时间为 UTC。读取报文的观测/签发/有效时段后，按 cityData 的时区和 UTC 偏移换算为当地时间，再与 nwpData 的 localTime 对比；不要把 UTC 钟点直接当作当地钟点。',
        'metarRaw 与 tafRaw 均为原始航空气象报文；自行读取温度、露点、风、云、天气现象及 TAF 的 FM/BECMG/TEMPO/AMD。METAR/SPECI 是当前实况，TAF 是先验预报；不能把 TAF 的 TX 或任何单条 TAF 当作事实或最终最高温。',
        '先完成 analysis，再给 action。analysis.keyEvidence 必须是简短、可审计的事实依据，而不是隐藏思维链：依次说明时间对齐、最新/连续实况与 TAF/NWP 是否一致、各路径的可信度和峰值区间、以及可成交盘口比较。',
        '实况纠偏：连续的 RA/DZ/TS、FG/BR、低云 BKN/OVC、温度横盘/回落或冷湿风切入，会降低晴空或偏热 NWP 路径可信度；CAVOK/少云、连续升温和有利的陆风则可反向支持上行。单条报文、单一风向或高露点都不足以构成确定结论；未提供的模型不得假定为 ECMWF、IFS、GFS 或 ICON，也不得声称固定模型优劣。',
        '先判断最高温的合理分布，再比较页面概率与 Buy Yes/Buy No 价格寻找错价。不同机场必须结合其位置、海陆风、地形、季节和当前当地时间分别判断。',
        '不要把高露点、某个风向或单一 NWP 当成绝对物理边界，不要使用“必然、近乎100%、不可能”等无法由输入证明的表述。',
        '只给出一个最值得关注的盘口；没有明显、可执行的优势时必须选择 WATCH 或 NO_TRADE，不要强行交易，不给仓位比例。高价格本身不是禁令，但若买入价高、证据不足或不确定性覆盖相邻桶，应选择 WATCH 或 NO_TRADE。',
        'marketData 中 displayed_probability_pct 只用于检查页面显示定价；买入决策只能以 buy_yes_cents 或 buy_no_cents 的实际可成交价格为准。缺失价格不得推算，且不得把 displayed_probability_pct 当作可买价格。',
        '若市场结算规则、温度桶边界、数据时效或最新实况不足以支持比较，必须在 risks 中说明，并选择 WATCH 或 NO_TRADE。action=TRADE 时，trade.bucket 必须精确匹配 marketData.rows 的 temperature_bucket，trade.buyPriceCents 必须等于该桶对应 side 的非空买入价；否则 trade 必须为 null。',
        '返回严格符合 output_schema 的 JSON object，不要 Markdown 或额外文字。字段必须按 analysis、action、confidence、summary、trade、recheckWhen 的顺序；不要添加字段。',
        '示例：{"analysis":{"weatherSummary":"连续低云和小雨使剩余升温受限。","expectedPeakRangeC":[27,29],"likelyBuckets":["28°C","29°C"],"marketSummary":"可成交价与该区间基本一致，未见足够边际。","keyEvidence":["最新 METAR 12:00Z 换算为当地 20:00。","连续两份 METAR 为 BKN/RA，且升温停滞。","NWP 路径仍有分歧，未能确认高温路径。","相邻桶实际买入价未留下明确缓冲。"],"risks":["下一份报文若转晴，峰值上限可能上修。"]},"action":"NO_TRADE","confidence":"low","summary":"当前信息不足以确认存在可交易的错价。","trade":null,"recheckWhen":"下一份 METAR 或盘口价格变化后复查"}',
      ].join('\n'),
    },
    { role: 'user' as const, content: JSON.stringify(payload) },
  ]

  const provider = profile.provider
  const modelName = provider?.model ?? `${profile.fallbackName.toLowerCase()}-unavailable`
  const traceId = randomUUID()
  const baseLog = {
    traceId,
    featureKey: profile.featureKey,
    templateKey: profile.templateKey,
    templateVersion: profile.templateVersion,
    templateVariant: profile.templateVariant,
    runGroup: traceId,
    provider: profile.providerName,
    modelName,
    cityId: city.id,
    cityName: city.nameCn || city.nameEn,
    stationIcao: city.airportCode,
    requestJson: JSON.stringify({ model: provider?.model ?? null, temperature: 0, max_tokens: profile.maxTokens, response_format: profile.useJsonResponseFormat ? { type: 'json_object' } : null, prompt_payload: payload }),
    messagesJson: JSON.stringify(messages),
    metadataJson: JSON.stringify(inputCounts),
  }

  if (!provider?.apiKey || !provider.model) {
    const fallback = unavailableResult(`${profile.fallbackName} 尚未配置，本次不交易。`, modelName, inputCounts)
    llmInteractionRepository.save({ ...baseLog, parsedJson: JSON.stringify(fallback), status: 'skipped', error: `${profile.providerName} is not configured.` })
    return fallback
  }

  const startedAt = Date.now()
  try {
    const client = new OpenAI({ apiKey: provider.apiKey, baseURL: provider.baseURL })
    const response = await client.chat.completions.create({
      model: provider.model,
      temperature: 0,
      max_tokens: profile.maxTokens,
      messages,
      ...(profile.useJsonResponseFormat ? { response_format: { type: 'json_object' as const } } : {}),
    })
    const responseText = rawResponseText(response)
    const parsed = parseJsonObject(responseText)
    const result = parsed ? parseResult(parsed, response.model || modelName, inputCounts, marketSnapshot.rows) : null
    const reachedOutputLimit = response.choices[0]?.finish_reason === 'length'
    const failureReason = reachedOutputLimit
      ? `${profile.fallbackName} 推理达到输出上限，尚未生成最终结论。`
      : `${profile.fallbackName} 返回格式无效，本次不交易。`
    const finalResult = result ?? unavailableResult(failureReason, response.model || modelName, inputCounts)
    llmInteractionRepository.save({
      ...baseLog,
      modelName: response.model || modelName,
      responseText,
      parsedJson: JSON.stringify(finalResult),
      status: result ? 'success' : 'error',
      error: result ? null : reachedOutputLimit ? `${profile.fallbackName} response ended because max_tokens was reached before final content.` : `${profile.fallbackName} returned an invalid market decision schema.`,
      durationMs: Date.now() - startedAt,
      promptTokens: response.usage?.prompt_tokens ?? null,
      completionTokens: response.usage?.completion_tokens ?? null,
      totalTokens: response.usage?.total_tokens ?? null,
    })
    return finalResult
  } catch (error) {
    const reason = `${profile.fallbackName} T3 调用失败：${error instanceof Error ? error.message : String(error)}`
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

export function runWeatherMarketDecision(
  city: City,
  input: {
    metarRaw: string[]
    tafRaw: string[]
    nwpData: WeatherMarketNwpInput[]
    marketLines: WeatherMarketLine[]
  },
) {
  return runWeatherMarketDecisionForProfile(city, input, DEEPSEEK_PROFILE)
}

export function runGeminiWeatherMarketDecision(
  city: City,
  input: {
    metarRaw: string[]
    tafRaw: string[]
    nwpData: WeatherMarketNwpInput[]
    marketLines: WeatherMarketLine[]
  },
) {
  return runWeatherMarketDecisionForProfile(city, input, GEMINI_PROFILE)
}
