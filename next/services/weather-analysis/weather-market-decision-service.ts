import type OpenAI from 'openai'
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

export type WeatherDecisionExperimentInput = {
  metarRaw: string[]
  tafRaw: string[]
  nwpData: WeatherMarketNwpInput[]
  marketLines: WeatherMarketLine[]
}

export type WeatherDecisionModelKey = 'deepseek' | 'gemini' | 'gpt_56_sol' | 'claude_opus_46_high' | 'grok_45'
export type WeatherDecisionPromptKey = 'mispricing_v4' | 'investment_v1' | 'investment_v2' | 'investment_v3'

type MarketSnapshot = {
  title: string
  rows: Array<{
    temperature_bucket: string
    displayed_probability_pct: number | null
    buy_yes_cents: number | null
    buy_no_cents: number | null
    volume_usd: number | null
  }>
}

type DecisionRunOutput = {
  runKey: string
  modelKey: WeatherDecisionModelKey
  modelLabel: string
  promptKey: WeatherDecisionPromptKey
  promptLabel: string
  result: WeatherMarketDecisionResult
  rawResponse: string | null
  requestJson: string
  messagesJson: string
  status: 'success' | 'error' | 'skipped'
  error: string | null
}

type LlmProvider = {
  name: string
  baseURL: string
  model: string
  apiKey?: string
}

type DecisionProfile = {
  modelKey: WeatherDecisionModelKey
  label: string
  featureKey: string
  provider: LlmProvider
  providerName: string
  fallbackName: string
  transport: 'openai_chat' | 'anthropic_messages'
  useJsonResponseFormat: boolean
  maxTokens: number
}

type DecisionPromptProfile = {
  promptKey: WeatherDecisionPromptKey
  label: string
  templateKey: string
  templateVersion: string
  templateVariant: string
  mode: 'mispricing' | 'investment'
}

const DEEPSEEK_PROFILE: DecisionProfile = {
  modelKey: 'deepseek',
  label: 'DeepSeek V4 Pro',
  featureKey: 'weather_analysis.market_decision',
  provider: agentConfig.llm.DEEPSEEK_OFFICIAL,
  providerName: 'DEEPSEEK_OFFICIAL',
  fallbackName: 'DeepSeek',
  transport: 'openai_chat',
  useJsonResponseFormat: true,
  maxTokens: MAX_COMPLETION_TOKENS,
}

const GEMINI_PROFILE: DecisionProfile = {
  modelKey: 'gemini',
  label: 'Gemini 3.1 Pro Preview',
  featureKey: 'weather_analysis.market_gemini_decision',
  provider: agentConfig.llm.CCAPI_GEMINI_31_PRO_PREVIEW,
  providerName: 'CCAPI_GEMINI_31_PRO_PREVIEW',
  fallbackName: 'Gemini',
  transport: 'openai_chat',
  // CC API 文档只保证 Chat Completions 兼容；Gemini 先以 Prompt 约束 JSON，避免依赖 response_format 支持。
  useJsonResponseFormat: false,
  maxTokens: MAX_COMPLETION_TOKENS,
}

const GPT_56_SOL_PROFILE: DecisionProfile = {
  modelKey: 'gpt_56_sol',
  label: 'GPT-5.6 Sol',
  featureKey: 'weather_analysis.market_gpt_56_sol_decision',
  provider: agentConfig.llm.CCAPI_GPT_56_SOL,
  providerName: 'CCAPI_GPT_56_SOL',
  fallbackName: 'GPT-5.6 Sol',
  transport: 'openai_chat',
  useJsonResponseFormat: false,
  maxTokens: MAX_COMPLETION_TOKENS,
}

const CLAUDE_OPUS_48_LOW_PROFILE: DecisionProfile = {
  // Keep the legacy modelKey/featureKey so existing experiment history and API payloads remain compatible.
  modelKey: 'claude_opus_46_high',
  label: 'Claude Opus 4.8 Low',
  featureKey: 'weather_analysis.market_claude_opus_46_high_decision',
  provider: agentConfig.llm.CCAPI_CLAUDE_OPUS_48_LOW,
  providerName: 'CCAPI_CLAUDE_OPUS_48_LOW',
  fallbackName: 'Claude Opus 4.8 Low',
  // Claude 走 CCAPI 的 Anthropic Messages 原生协议，避免 OpenAI 兼容层把最终文本丢在 reasoning_content 中。
  transport: 'anthropic_messages',
  useJsonResponseFormat: false,
  maxTokens: MAX_COMPLETION_TOKENS,
}

const GROK_45_PROFILE: DecisionProfile = {
  modelKey: 'grok_45',
  label: 'Grok 4.5',
  featureKey: 'weather_analysis.market_grok_45_decision',
  provider: agentConfig.llm.CCAPI_GROK_45,
  providerName: 'CCAPI_GROK_45',
  fallbackName: 'Grok 4.5',
  transport: 'openai_chat',
  useJsonResponseFormat: false,
  maxTokens: MAX_COMPLETION_TOKENS,
}

const MODEL_PROFILES: Record<WeatherDecisionModelKey, DecisionProfile> = {
  deepseek: DEEPSEEK_PROFILE,
  gemini: GEMINI_PROFILE,
  gpt_56_sol: GPT_56_SOL_PROFILE,
  claude_opus_46_high: CLAUDE_OPUS_48_LOW_PROFILE,
  grok_45: GROK_45_PROFILE,
}

const MISPICING_V4_PROMPT: DecisionPromptProfile = {
  promptKey: 'mispricing_v4',
  label: '错价判断 v4',
  templateKey: 'weather_market_decision',
  templateVersion: 'template-4',
  templateVariant: 'airport-weather-market-mispricing-v4',
  mode: 'mispricing',
}

const INVESTMENT_V1_PROMPT: DecisionPromptProfile = {
  promptKey: 'investment_v1',
  label: '投资筛选 v1',
  templateKey: 'weather_market_investment',
  templateVersion: 'template-1',
  templateVariant: 'airport-weather-investment-v1',
  mode: 'investment',
}

const INVESTMENT_V2_PROMPT: DecisionPromptProfile = {
  promptKey: 'investment_v2',
  label: '投资筛选 v2',
  templateKey: 'weather_market_investment',
  templateVersion: 'template-2',
  templateVariant: 'airport-weather-investment-v2',
  mode: 'investment',
}

const INVESTMENT_V3_PROMPT: DecisionPromptProfile = {
  promptKey: 'investment_v3',
  label: '路径验证 v3',
  templateKey: 'weather_market_path_verification',
  templateVersion: 'template-3',
  templateVariant: 'airport-weather-path-verification-v3',
  mode: 'investment',
}

const PROMPT_PROFILES: Record<WeatherDecisionPromptKey, DecisionPromptProfile> = {
  mispricing_v4: MISPICING_V4_PROMPT,
  investment_v1: INVESTMENT_V1_PROMPT,
  investment_v2: INVESTMENT_V2_PROMPT,
  investment_v3: INVESTMENT_V3_PROMPT,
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

function openAiResponseContent(response: OpenAI.Chat.Completions.ChatCompletion) {
  const content = response.choices[0]?.message?.content
  if (typeof content === 'string' && content.trim()) return content

  return ''
}

class ProviderResponseError extends Error {
  constructor(message: string, readonly rawResponse: string) {
    super(message)
    this.name = 'ProviderResponseError'
  }
}

function providerErrorRawResponse(error: unknown) {
  if (error instanceof ProviderResponseError) return error.rawResponse
  if (error && typeof error === 'object') {
    const candidate = error as { name?: unknown; message?: unknown; status?: unknown; request_id?: unknown; error?: unknown }
    return JSON.stringify({
      name: candidate.name,
      message: candidate.message,
      status: candidate.status,
      requestId: candidate.request_id,
      providerError: candidate.error,
    }, null, 2)
  }
  return String(error)
}

type AnthropicMessageResponse = {
  id?: string
  model?: string
  stop_reason?: string | null
  content?: Array<{ type?: string; text?: string; name?: string; input?: unknown }>
  usage?: { input_tokens?: number; output_tokens?: number }
}

function anthropicTextContent(response: AnthropicMessageResponse) {
  return (response.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text?.trim() ?? '')
    .filter(Boolean)
    .join('\n')
}

function anthropicDecisionToolInput(response: AnthropicMessageResponse) {
  const toolUse = (response.content ?? []).find((block) => block.type === 'tool_use' && block.name === 'submit_weather_decision')
  return objectValue(toolUse?.input)
}

const CLAUDE_DECISION_TOOL = {
  name: 'submit_weather_decision',
  description: 'Submit the final airport-weather market decision. This only returns structured analysis to the caller; it does not place any order or cause an external side effect.',
  input_schema: {
    type: 'object',
    properties: {
      analysis: { type: 'object', description: 'weatherSummary, expectedPeakRangeC, likelyBuckets, marketSummary, keyEvidence, risks' },
      weatherState: { type: 'object', description: 'V2 only: observedTrend, dominantMechanism, mechanismStatus, tafSignal, nwpSignal, relativeBias, evidence' },
      terminalForecast: { type: 'object', description: 'V2 only: expectedPeakTimeLocal, expectedPeakRangeC, bucketProbabilities, mainScenario, alternativeScenario' },
      investmentCase: { type: 'object', description: 'opportunityClass, thesisType, bucket, side, estimatedProbabilityRangePct, executablePriceCents, edgeRangePct, whyNow, catalyst, invalidation' },
      action: { type: 'string', enum: ['TRADE', 'WATCH', 'NO_TRADE'] },
      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      summary: { type: 'string' },
      trade: { description: 'null, or {bucket, side, buyPriceCents, reason}' },
      recheckWhen: { type: 'string' },
    },
    required: ['analysis', 'action', 'confidence', 'summary', 'trade', 'recheckWhen'],
  },
} as const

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

function opportunityClass(value: unknown): NonNullable<WeatherMarketDecisionResult['investmentCase']>['opportunityClass'] {
  if (value === 'HIGH_PROBABILITY' || value === 'INFORMATION_EDGE' || value === 'ASYMMETRIC_VALUE' || value === 'CONDITIONAL_SETUP') return value
  return 'NONE'
}

function thesisType(value: unknown): NonNullable<WeatherMarketDecisionResult['investmentCase']>['thesisType'] {
  if (value === 'CONSENSUS_CONFIRMATION' || value === 'OBSERVATION_EDGE' || value === 'FORECAST_DIVERGENCE' || value === 'PRICE_ASYMMETRY' || value === 'TRIGGER_SETUP') return value
  return 'NONE'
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

async function buildMarketSnapshot(lines: WeatherMarketLine[]): Promise<MarketSnapshot> {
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
  requireInvestmentCase = false,
  requireTerminalForecast = false,
): WeatherMarketDecisionResult | null {
  // 新模板只要求 action 和 summary。兼容旧嵌套字段，避免模型少给一个展示字段就整次降级为“格式无效”。
  const decision = objectValue(parsed.decision) ?? parsed
  const weather = objectValue(parsed.weatherView)
  const market = objectValue(parsed.marketView)
  const analysis = objectValue(parsed.analysis)
  const weatherState = objectValue(parsed.weatherState)
  const terminalForecast = objectValue(parsed.terminalForecast)
  const investment = objectValue(parsed.investmentCase)
  const action = decisionAction(decision.action)
  if (!action) return null
  const opportunity = objectValue(parsed.trade) ?? objectValue(parsed.opportunity) ?? objectValue(market?.opportunity)
  const side = opportunity?.side
  const range = Array.isArray(analysis?.expectedPeakRangeC)
    ? analysis.expectedPeakRangeC
    : Array.isArray(terminalForecast?.expectedPeakRangeC)
      ? terminalForecast.expectedPeakRangeC
      : Array.isArray(weather?.expectedPeakRangeC)
        ? weather.expectedPeakRangeC
        : []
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
  const investmentProbabilityRange = Array.isArray(investment?.estimatedProbabilityRangePct) ? investment.estimatedProbabilityRangePct : []
  const investmentEdgeRange = Array.isArray(investment?.edgeRangePct) ? investment.edgeRangePct : []
  const investmentSide = investment?.side === 'YES' || investment?.side === 'NO' ? investment.side : null
  const parsedOpportunityClass = opportunityClass(investment?.opportunityClass)
  const parsedThesisType = thesisType(investment?.thesisType)
  const investmentBucket = textValue(investment?.bucket)
  const probabilityLow = finiteNumber(investmentProbabilityRange[0])
  const probabilityHigh = finiteNumber(investmentProbabilityRange[1])
  const investmentPrice = finiteNumber(investment?.executablePriceCents)
  const edgeLow = finiteNumber(investmentEdgeRange[0])
  const edgeHigh = finiteNumber(investmentEdgeRange[1])
  const investmentQuotedPrice = investmentSide === 'YES'
    ? marketRows.find((row) => row.temperature_bucket === investmentBucket)?.buy_yes_cents
    : investmentSide === 'NO'
      ? marketRows.find((row) => row.temperature_bucket === investmentBucket)?.buy_no_cents
      : null
  const hasCandidate = parsedOpportunityClass !== 'NONE'
  const validInvestmentCandidate = hasCandidate &&
    parsedThesisType !== 'NONE' &&
    investmentSide !== null &&
    investmentBucket.length > 0 &&
    probabilityLow !== null &&
    probabilityHigh !== null &&
    probabilityLow >= 0 &&
    probabilityHigh <= 100 &&
    probabilityLow <= probabilityHigh &&
    investmentPrice !== null &&
    investmentQuotedPrice !== null &&
    investmentPrice === investmentQuotedPrice &&
    edgeLow !== null &&
    edgeHigh !== null &&
    Math.abs(edgeLow - (probabilityLow - investmentPrice)) < 0.01 &&
    Math.abs(edgeHigh - (probabilityHigh - investmentPrice)) < 0.01
  if (requireInvestmentCase && action === 'TRADE') {
    // 只有真正发出 TRADE 指令时才把模型的投资字段当作可执行订单校验。
    // WATCH / NO_TRADE 是研究结论，不能因为候选字段不完整或彼此不一致而丢弃整份天气分析。
    if (!investment || !validInvestmentCandidate) return null
    if (action === 'TRADE' && parsedOpportunityClass !== 'HIGH_PROBABILITY' && parsedOpportunityClass !== 'INFORMATION_EDGE') return null
    if (action === 'TRADE' && (
      tradeBucket !== investmentBucket ||
      side !== investmentSide ||
      tradePriceCents !== investmentPrice
    )) return null
  }
  const resultInvestment = validInvestmentCandidate
    ? {
        opportunityClass: parsedOpportunityClass,
        thesisType: parsedThesisType,
        bucket: investmentBucket,
        side: investmentSide as 'YES' | 'NO',
        estimatedProbabilityRangePct: [probabilityLow, probabilityHigh] as [number | null, number | null],
        executablePriceCents: investmentPrice,
        edgeRangePct: [edgeLow, edgeHigh] as [number | null, number | null],
        whyNow: textValue(investment?.whyNow),
        catalyst: textValue(investment?.catalyst),
        invalidation: textValue(investment?.invalidation),
      }
    : {
        opportunityClass: 'NONE' as const,
        thesisType: 'NONE' as const,
        bucket: '',
        side: null,
        estimatedProbabilityRangePct: [null, null] as [null, null],
        executablePriceCents: null,
        edgeRangePct: [null, null] as [null, null],
        whyNow: '',
        catalyst: '',
        invalidation: '',
      }
  const parsedBucketProbabilities = Array.isArray(terminalForecast?.bucketProbabilities)
    ? terminalForecast.bucketProbabilities.flatMap((item) => {
        const row = objectValue(item)
        const bucket = textValue(row?.bucket)
        const probabilityPct = finiteNumber(row?.probabilityPct)
        if (!bucket || probabilityPct === null || probabilityPct < 0 || probabilityPct > 100) return []
        return [{ bucket, probabilityPct }]
      })
    : []
  const marketBuckets = marketRows.map((row) => row.temperature_bucket)
  const uniqueForecastBuckets = new Set(parsedBucketProbabilities.map((row) => row.bucket))
  const probabilityTotal = parsedBucketProbabilities.reduce((sum, row) => sum + row.probabilityPct, 0)
  const hasCompleteTerminalDistribution = Boolean(terminalForecast) &&
    parsedBucketProbabilities.length === marketBuckets.length &&
    uniqueForecastBuckets.size === marketBuckets.length &&
    marketBuckets.every((bucket) => uniqueForecastBuckets.has(bucket)) &&
    Math.abs(probabilityTotal - 100) <= 0.5
  if (requireTerminalForecast && action === 'TRADE') {
    const selectedBucketProbability = parsedBucketProbabilities.find((row) => row.bucket === investmentBucket)?.probabilityPct
    const selectedSideProbability = selectedBucketProbability === undefined
      ? null
      : investmentSide === 'YES'
        ? selectedBucketProbability
        : investmentSide === 'NO'
          ? 100 - selectedBucketProbability
          : null
    if (
      !hasCompleteTerminalDistribution ||
      selectedSideProbability === null ||
      probabilityLow === null ||
      probabilityHigh === null ||
      selectedSideProbability < probabilityLow ||
      selectedSideProbability > probabilityHigh
    ) return null
  }
  return {
    ...(weatherState ? {
      weatherState: {
        observedTrend: textValue(weatherState.observedTrend),
        dominantMechanism: textValue(weatherState.dominantMechanism),
        mechanismStatus: textValue(weatherState.mechanismStatus),
        tafSignal: textValue(weatherState.tafSignal),
        nwpSignal: textValue(weatherState.nwpSignal),
        relativeBias: textValue(weatherState.relativeBias),
        evidence: textList(weatherState.evidence),
      },
    } : {}),
    ...(terminalForecast ? {
      terminalForecast: {
        expectedPeakTimeLocal: textValue(terminalForecast.expectedPeakTimeLocal),
        expectedPeakRangeC: [finiteNumber(range[0]), finiteNumber(range[1])] as [number | null, number | null],
        bucketProbabilities: parsedBucketProbabilities,
        mainScenario: textValue(terminalForecast.mainScenario),
        alternativeScenario: textValue(terminalForecast.alternativeScenario),
      },
    } : {}),
    analysis: {
      weatherSummary: textValue(analysis?.weatherSummary, weatherState?.observedTrend, weather?.summary),
      expectedPeakRangeC: [finiteNumber(range[0]), finiteNumber(range[1])],
      likelyBuckets: textList(analysis?.likelyBuckets ?? weather?.likelyBuckets),
      marketSummary: textValue(analysis?.marketSummary, market?.summary),
      keyEvidence: textList(analysis?.keyEvidence ?? weather?.keyEvidence),
      risks: textList(analysis?.risks ?? weather?.mainUncertainties),
    },
    investmentCase: resultInvestment,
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
    investmentCase: {
      opportunityClass: 'NONE',
      thesisType: 'NONE',
      bucket: '',
      side: null,
      estimatedProbabilityRangePct: [null, null],
      executablePriceCents: null,
      edgeRangePct: [null, null],
      whyNow: '',
      catalyst: '',
      invalidation: '',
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
  input: WeatherDecisionExperimentInput,
  profile: DecisionProfile,
  prompt: DecisionPromptProfile,
  context: { runGroup?: string; marketSnapshot?: MarketSnapshot } = {},
): Promise<DecisionRunOutput> {
  const marketSnapshot = context.marketSnapshot ?? await buildMarketSnapshot(input.marketLines)
  const inputCounts = {
    metar: input.metarRaw.length,
    taf: input.tafRaw.length,
    nwp: input.nwpData.length,
    market: marketSnapshot.rows.length,
  }
  const payload = {
    task: prompt.promptKey === 'investment_v2'
      ? '先在不看盘口的情况下判断实况走势、主导天气机制以及 TAF/NWP 路径是否正被验证或推翻，形成所有互斥温度桶的终局概率；随后比较实际可成交价格，筛选一个最有投资价值的机会'
      : prompt.mode === 'investment'
      ? '先独立判断指定机场当日最高温的概率分布，再从高胜率确认、信息优势、赔率不对称或等待触发等方向筛选可投资机会；目标不是寻找或证明市场错价'
      : '判断指定机场当日最高温的合理分布，并检查当前温度盘口是否存在值得交易的错价',
    output_schema: {
      analysis: '必须首先输出对象：weatherSummary, expectedPeakRangeC=[number|null,number|null], likelyBuckets=string[], marketSummary, keyEvidence=string[], risks=string[]；keyEvidence 按“本地时间对齐、实况与预报核验、模型/峰值判断、可成交盘口比较”的顺序给出 3–6 条简短且可核验的事实。不得输出逐步思维链或未提供数据的推断。',
      ...(prompt.promptKey === 'investment_v2' ? {
        weatherState: '必须输出对象：observedTrend=当前升温/横盘/回落走势，dominantMechanism=主导天气机制，mechanismStatus=加强|减弱|已确认|未确认，tafSignal=TAF 预期的关键天气转折及实况验证情况，nwpSignal=各 NWP 路径、峰值和实况偏差，relativeBias=相对 NWP 中位路径及市场中心的上移|下移|不变，evidence=string[]。',
        terminalForecast: '必须输出对象：expectedPeakTimeLocal，expectedPeakRangeC=[number|null,number|null]，bucketProbabilities=[{bucket,probabilityPct}]，mainScenario，alternativeScenario。bucket 必须覆盖 marketData 中所有互斥温度桶且精确匹配其名称；概率总和应为 100，无法精确判断时仍应体现不确定性而不是省略桶。',
      } : {}),
      ...(prompt.mode === 'investment' ? {
        investmentCase: '必须输出对象：opportunityClass=HIGH_PROBABILITY|INFORMATION_EDGE|ASYMMETRIC_VALUE|CONDITIONAL_SETUP|NONE，thesisType=CONSENSUS_CONFIRMATION|OBSERVATION_EDGE|FORECAST_DIVERGENCE|PRICE_ASYMMETRY|TRIGGER_SETUP|NONE，bucket，side=YES|NO|null，estimatedProbabilityRangePct=[number|null,number|null]（所选 side 获胜的概率），executablePriceCents=number|null，edgeRangePct=[number|null,number|null]，whyNow，catalyst，invalidation。edgeRangePct 等于概率区间两端减可成交价格；没有候选时使用 NONE、空字符串和 null。',
      } : {}),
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
      `时区=${city.timezone}`,
      `坐标=${city.latitude ?? '--'}, ${city.longitude ?? '--'}`,
    ].join('，'),
    metarRaw: input.metarRaw.filter((report) => report.trim().length > 0),
    tafRaw: input.tafRaw.filter((report) => report.trim().length > 0),
    nwpData: input.nwpData,
    marketData: marketSnapshot,
    ...(profile.transport === 'anthropic_messages' ? {
      finalSubmissionInstruction: '完成内部分析后，必须且只能调用一次 submit_weather_decision 工具来提交最终结构化决策。不要把最终答案写在普通文本中。',
    } : {}),
  }
  const messages = [
    {
      role: 'system' as const,
      content: (prompt.promptKey === 'investment_v3' ? [
        '你是机场温度预测市场的**实时路径验证分析师**。你不预测精确最终温度（34.4 vs 34.5 不可能预测），而是判断：当前连续实况正在验证哪条路径？市场定价是否仍锚定在早晨的预期上？',
        '',
        '# 核心能力（来自你的训练数据）',
        '- 识别 METAR 序列中的升温/压温模式（晴空辐射、低云限制、海陆风、对流、锋面）',
        '- 理解 TAF 中的天气转折含义（FM/BECMG/TEMPO）及其验证状态',
        '- 判断 NWP 路径与实况的对齐度（实况在上限/中位/下限）',
        '- 识别市场定价滞后：盘口仍反映"早晨 NWP"而实况已偏离',
        '',
        '# 任务',
        '根据连续实况判断升温路径相对早晨预期是上移、下移还是一致，并检查市场定价是否仍在定价"旧路径"。',
        '',
        '# 输入',
        '- cityData: {机场、时区、季节、地理特征、坐标}',
        '- metarRaw: [最近 3-6 份 METAR 原文，按时间倒序]',
        '- tafRaw: [TAF 原文，注意签发时间和有效时段]',
        '- nwpData: [{modelLabel, hourly: [{localTime, temperatureC}]}]  // 多模型路径',
        '- marketData: {title, rows: [{bucket, buy_yes_cents, buy_no_cents, volume}]}',
        '',
        '# 关键约束',
        '1. **时间对齐优先**：METAR 的 Z 时间必须按 cityData 的时区换算为当地时间，再与 NWP 的 localTime 对齐。UTC 错一小时整个判断作废。',
        '2. **连续性 > 单点**：单份 METAR 的高/低温是噪音，连续 3 份的趋势才是信号。',
        '3. **机制识别**：必须基于 METAR 的云（SKC/FEW/SCT/BKN/OVC）、天气现象（RA/DZ/TS/FG/BR）、风、温度趋势来识别机制，不能凭"常识"臆测。',
        '4. **相对判断不追求精度**：不预测"峰值 29.3°C"，而是"实况正验证 NWP 上限路径，相对早晨预期上移 1-2°C"。',
        '5. **盘口现实**：只能用 buy_yes_cents 和 buy_no_cents，displayed_probability_pct 仅供页面校验。缺失价格不得推算。',
        '6. **不确定性诚实**：如果距峰值还远（>2h）、实况太少（<3 份）、机制不明，必须说 confidence=low 且 action=WATCH 或 NO_TRADE。',
        '',
        '# 时间窗口分级',
        '**观望期**（当地 10 点前）：实况参考价值低，主要依赖 TAF 和 NWP，confidence 不超过 low。',
        '**验证期**（当地 11-13 点）：**黄金窗口**，连续实况已能验证路径但距峰值还有缓冲，最佳决策时段。',
        '**终局期**（当地 14-15 点）：距峰值 <1h，路径已基本锁定，调整空间小。',
        '**异常期**（当地 16 点后）：如果还没到峰值，反而是下行信号（云增/海风/对流）。',
        '',
        '# 典型机制识别（必须基于 METAR 证据）',
        '**晴空辐射升温**：连续 CAVOK 或 FEW + 弱风（<5kt）+ 连续升温 → 峰值通常在当地 14-15 时，可能突破 NWP 上限。',
        '**低云压温**：连续 BKN/OVC 低云 + 升温停滞或横盘 → 峰值提前且偏低，贴近 NWP 下限。',
        '**海陆风转换**：上午陆风（离岸）+ 升温 → 午后风向转为海风（向岸）→ 温度回落或横盘，峰值在风向转换前。',
        '**降水压制**：连续 RA/DZ/TS + 温度横盘/回落 → 峰值大幅下修，可能低于所有 NWP。',
        '**对流触发**：湿度高 + 云增 + 可能降水 → 原升温路径中断。',
        '**冷锋过境**：风向突变（如 SW→NW）+ 温度断崖下降 → 原路径完全失效。',
        '不要生造机制。如果 METAR 特征不明显，说"升温机制不明确，依赖 NWP"。',
        '',
        '# 输出结构',
        'output_schema 保持与 investment_v1/v2 兼容，但增强以下字段的语义：',
        '',
        '**analysis.weatherSummary**: "实况正验证 NWP 上限路径，相对早晨预期上移 1-2°C" 而不是 "温度较高"',
        '**analysis.expectedPeakRangeC**: 粗粒度区间，不追求 0.1 精度，例如 [29, 31]',
        '**analysis.likelyBuckets**: 最可能的 2-3 个桶，优先选路径中心桶而非边界桶',
        '**analysis.marketSummary**: "市场隐含期望约 28°C，但实况路径已偏向 29-30°C"',
        '**analysis.keyEvidence**: 3-6 条可审计证据，格式：',
        '  - "当地 13:20（距峰值约 1h，黄金验证窗口）"',
        '  - "最新 METAR 28.2°C，30min delta=+1.1°C，60min delta=+1.8°C"',
        '  - "连续 3 份 METAR 均 CAVOK，支持辐射路径"',
        '  - "TAF 预期的 15Z 云增（SCT020）未发生，仍 CAVOK"',
        '  - "NWP 集合峰值 26-29°C，实况已 28.2°C 达 NWP 75 分位且仍在升"',
        '  - "29°C Buy Yes=42¢，明显低于当前路径隐含概率"',
        '**analysis.risks**: 最强反证，例如 "若下一份 METAR 出现 SCT/BKN 或升温停滞，路径可能转向中位"',
        '',
        '**investmentCase.opportunityClass**: 优先 INFORMATION_EDGE（连续实况已改变路径但盘口滞后）',
        '**investmentCase.thesisType**: 优先 OBSERVATION_EDGE（实况验证带来的信息优势）',
        '**investmentCase.estimatedProbabilityRangePct**: 基于当前路径判断的概率区间，粗粒度（5-10 个百分点）',
        '**investmentCase.whyNow**: "连续实况验证了 XX 路径，机制仍在加强，但盘口仍按早晨中位定价"',
        '**investmentCase.catalyst**: "下一份 METAR 继续升温且保持 CAVOK" 而不是模糊的"天气好转"',
        '**investmentCase.invalidation**: "下一份 METAR 出现 BKN/OVC 或温度回落 >0.3°C" 而不是"天气转坏"',
        '',
        '# 市场隐含预期反推',
        '根据各桶的 buy_yes_cents 反推市场当前定价的期望温度：',
        '例如：26°C Yes=15¢, 27°C Yes=35¢, 28°C Yes=55¢, 29°C Yes=25¢ → 市场隐含期望约 27.5-28°C',
        '如果你的路径判断是 29-30°C，则市场 still 在定价旧预期，存在 1.5-2°C 的偏差。',
        '',
        '# 边界桶规避',
        '如果路径判断跨 3 个桶（如 28-30°C），不要选边界桶（28 或 30），优先选中心桶（29），避免收益分散。',
        '只有路径高度集中在某个边界桶（如 NWP 上限 29°C，实况已 28.8°C 且仍在加速）才选边界。',
        '',
        '# 交易纪律',
        '**TRADE 条件**（全部满足）：',
        '1. 时间窗口：处于验证期（当地 11-13 点）或终局期且路径明确',
        '2. 证据充分：至少 3 份连续 METAR + 机制识别清晰',
        '3. 路径偏离：相对 NWP 中位或市场隐含预期偏离 ≥1.5°C',
        '4. 价格错配：estimatedProbabilityRange 与 executablePrice 的 edge ≥8%',
        '5. 反证可控：risks 中的反证不足以推翻路径判断',
        '',
        '**WATCH 条件**（任一满足）：',
        '- 时间窗口：观望期（<11 点）或异常期（>16 点且未到峰值）',
        '- 证据不足：METAR <3 份或机制不明确',
        '- 路径不明：NWP 分歧大且实况未能明确验证某条路径',
        '- 边界风险：路径跨多个桶且无法确定中心',
        '',
        '**NO_TRADE**：无明确路径偏离，或盘口已充分反映实况。',
        '',
        '# confidence 定义',
        '- **high**: 验证期 + 连续 3+ 份 METAR + 机制明确 + 路径与 NWP 某条路径高度吻合',
        '- **medium**: 验证期 + 连续 3 份 METAR + 机制可识别但有不确定性',
        '- **low**: 观望期 / 终局期 / 实况不足 / 机制不明',
        '',
        'confidence 是"分析可靠度"不是"事件胜率"。事件胜率写在 estimatedProbabilityRangePct。',
        '',
        '# 输出格式',
        '返回严格符合 output_schema 的 JSON，字段顺序：analysis, investmentCase, action, confidence, summary, trade, recheckWhen。',
        '不要输出 Markdown、思维链、额外字段。',
        '',
        '# 示例',
        '输入：',
        '- 当地时间：14:35（距峰值约 30min）',
        '- 最新 METAR：14:20Z 28.5°C CAVOK 22008KT',
        '- 前 2 份：13:50Z 27.8°C CAVOK, 13:20Z 27.0°C FEW030',
        '- TAF：12Z 签发，预期 15Z BECMG SCT020（云增）',
        '- NWP：GFS 29°C, ECMWF 27°C, 集合中位 28°C',
        '- 盘口：28°C Yes=55¢, 29°C Yes=38¢, 30°C Yes=18¢',
        '',
        '输出：',
        '{"analysis":{"weatherSummary":"实况正验证 GFS 上限路径，相对 ECMWF 上移 2°C，相对市场隐含期望（28°C）上移 1-1.5°C。","expectedPeakRangeC":[29,30],"likelyBuckets":["29°C"],"marketSummary":"市场隐含期望约 28°C（28°C Yes=55¢为中心），实况路径已偏向 29°C。","keyEvidence":["当地 14:35（距峰值约 30min，终局期）","最新 METAR 28.5°C，30min delta=+0.7°C，60min delta=+1.5°C，加速升温","连续 3 份 METAR 均 CAVOK/FEW，支持辐射路径","TAF 预期的 15Z 云增（SCT020）未发生，仍 CAVOK","NWP 集合 26-29°C，实况 28.5°C 已超 ECMWF（27°C），接近 GFS（29°C）","29°C Buy Yes=38¢，隐含概率 38%，明显低于当前路径"],"risks":["若下一份 METAR 出现 SCT/BKN 或升温停滞，峰值可能在 28-29°C 而非 29-30°C"]},"investmentCase":{"opportunityClass":"INFORMATION_EDGE","thesisType":"OBSERVATION_EDGE","bucket":"29°C","side":"YES","estimatedProbabilityRangePct":[55,70],"executablePriceCents":38,"edgeRangePct":[17,32],"whyNow":"TAF 预期的云增未发生，辐射路径延续，实况已 28.5°C 且加速，但盘口仍按早晨 NWP 中位（28°C）定价。","catalyst":"下一份 METAR（15Z）继续升温且保持 CAVOK","invalidation":"下一份 METAR 出现 SCT/BKN 或温度回落 >0.3°C"},"action":"TRADE","confidence":"medium","summary":"辐射升温已确认，TAF 云增滞后，距峰值 30min，实况验证 GFS 路径，29°C Yes 38¢ 低估路径验证。","trade":{"bucket":"29°C","side":"YES","buyPriceCents":38,"reason":"利用连续实况验证上限路径但盘口仍按中位定价的窗口"},"recheckWhen":"15Z METAR 发布后（约 15 分钟）或出现云增/升温停滞"}',
      ] : prompt.promptKey === 'investment_v2' ? [
        '你是机场当日最高温预测市场的投资分析员。根据决策时刻已经可见的 METAR、TAF、NWP 和可成交盘口，估计最终最高温在所有互斥温度桶中的概率，并筛选一个最有投资价值的盘口；证据不足时选择 WATCH 或 NO_TRADE。',
        '只能使用输入中的事实。缺失资料写“未知”，不得补造天气数据、模型身份、发布时间、历史规律、市场规则或结算规则。',
        '先忽略盘口完成天气判断，再读取价格。依次判断当前实况走势和主导天气机制；以 NWP 为初始路径、TAF 为天气状态转折预期、连续 METAR 为验证或推翻路径的实时证据；比较实况与 NWP 的温度差、升温斜率、剩余升温空间和峰值时间；最后形成完整温度桶概率。不得根据盘口价格反向修改天气结论。',
        '必须识别主导机制，例如晴空辐射升温、低云限制、降水限制、海陆风或冷暖平流、对流或复杂地形，并判断它正在加强、减弱、已确认还是尚未确认。说明 TAF 的关键转折是否如期发生，以及实况正在贴近、落后还是领先哪类 NWP 路径。',
        '“偏冷或偏热”必须有参照物：明确说明最终分布相对 NWP 中位路径以及市场中心温度是上移、下移还是基本不变。连续趋势高于单条报文，实况高于预报；不得把单条 METAR、单一风向、露点或单个 NWP 当成确定结论。',
        '正确对齐 METAR/TAF 的 UTC 时间、机场当地时间、目标日期、决策时刻和预计峰值时刻。输入不足以可靠换算时标为未知，不得猜测。模型分歧越大、距峰值越远、数据越旧或相邻桶边界越敏感，概率越应分散。',
        'terminalForecast.bucketProbabilities 必须覆盖 marketData 的全部互斥桶并合计 100%。先得到该分布，再用实际 buy_yes_cents/buy_no_cents 检查各桶；displayed_probability_pct 仅供页面核对，缺失价格不得推算。只选择一个最佳候选。',
        '投资结论必须说明优势属于多源确认、连续新实况带来的信息优势、赔率不对称还是等待触发，并给出最大反证、下一催化剂和明确证伪条件。只有天气证据、可成交价格、信息时效和桶边界都清楚时才可 TRADE；否则 WATCH 或 NO_TRADE。',
        'investmentCase、trade 和价格必须与 marketData 完全一致；edgeRangePct 等于所选 side 的概率区间两端减实际买入价。直接 TRADE 仅限 HIGH_PROBABILITY 或证据扎实的 INFORMATION_EDGE，且至少两个独立证据族支持。ASYMMETRIC_VALUE 和 CONDITIONAL_SETUP 只能 WATCH。',
        'analysis 用于兼容展示：概括天气终局、最可能桶、盘口结论、3–6 条可审计证据及最强反证。confidence 表示分析可靠度，不是事件胜率。输出严格符合 output_schema 的 JSON，不输出 Markdown、额外字段或隐藏思维链。',
      ] : prompt.mode === 'investment' ? [
        '你是机场当日最高温预测市场的投资决策分析员。你的目标是寻找证据充分、价格合适、可执行的投资情形，而不是刻意证明市场存在错价，也不是为了输出交易而逆向市场。',
        '只根据本次提供的具体机场、当天 METAR 原始序列、TAF 原始报文、NWP 逐小时路径和页面盘口作判断；不要进行历史相似日类比，不得补造未提供的数据或结算规则。',
        '使用“两阶段、市场盲评优先”的流程：第一阶段暂时忽略 marketData 的概率和价格，仅根据天气证据形成最高温概率区间、最可能桶及备选桶；第二阶段才读取每个桶的 Buy Yes/Buy No 可成交价，逐一检查投资价值。不要因为价格看起来反常就反向修改第一阶段的天气判断。',
        '时间对齐（必须先做）：METAR 与 TAF 中的 Z 时间为 UTC。读取报文的观测/签发/有效时段后，按 cityData 的 IANA 时区及目标日期的夏令时规则换算为当地时间，再与 nwpData 的 localTime 对比；不要把 UTC 钟点直接当作当地钟点。',
        'metarRaw 与 tafRaw 均为原始航空气象报文；自行读取温度、露点、风、云、天气现象及 TAF 的 FM/BECMG/TEMPO/AMD。METAR/SPECI 是当前实况，TAF 是先验预报；不能把 TAF 的 TX 或任何单条 TAF 当作事实或最终最高温。',
        '实况纠偏：连续的 RA/DZ/TS、FG/BR、低云 BKN/OVC、温度横盘/回落或冷湿风切入，会降低晴空或偏热 NWP 路径可信度；CAVOK/少云、连续升温和有利的陆风可支持上行。优先寻找“最新连续 METAR 已明显偏离既有 NWP/TAF 路径、而盘口尚未充分调整”的信息优势；必须说明偏离发生在何时、持续几份报文、以及它如何改变最高温桶的分布。单条报文、单一风向或高露点都不足以构成确定结论；未提供的模型不得假定为 ECMWF、IFS、GFS 或 ICON，也不得声称固定模型优劣。',
        '候选机会必须归入且只能归入一类：HIGH_PROBABILITY=天气路径获得多源确认且可成交价格仍合理；INFORMATION_EDGE=连续新实况已使旧预报路径失效或明显偏移；ASYMMETRIC_VALUE=胜率未必高但赔率补偿充分；CONDITIONAL_SETUP=当前证据不足、等明确触发后才有价值；NONE=没有可投资点。thesisType 进一步说明逻辑来源。',
        '优先保障命中质量：只有 HIGH_PROBABILITY 或证据非常扎实的 INFORMATION_EDGE 可以直接 TRADE。ASYMMETRIC_VALUE 即使期望值看似为正，也因命中率较低一律 WATCH；CONDITIONAL_SETUP 一律 WATCH；没有具体候选则 NO_TRADE。',
        '概率必须用区间表达，按 5 个百分点左右的粗粒度估计，证据越少、模型分歧越大、峰值尚未来临越久，区间必须越宽。不得把多个高度相关的 NWP 路径当作独立投票，不得从“多数模型落在某桶”直接得出精确概率。',
        '直接 TRADE 需要同时满足：(1) 至少两个相互独立的证据族支持，例如连续实况与 NWP/TAF；(2) 主导反证已在 risks 中列出且不足以推翻结论；(3) 目标桶边界、数据时效和实际可成交价均清楚。没有固定的百分点安全垫；应根据连续 METAR 是否已造成尚未被盘口吸收的路径变化、价格与概率区间的关系，以及相邻桶边界风险作整体判断。任一条件未通过就 WATCH 或 NO_TRADE。',
        'confidence 表示“本次分析结论的可靠度”，不是目标事件的胜率。事件胜率只写入 estimatedProbabilityRangePct。不要用 high confidence 掩盖低胜率赔率交易。',
        '先完成 analysis，再给 investmentCase 和 action。analysis.keyEvidence 只写 3–6 条简短、可审计事实，不输出逐步思维链；至少覆盖本地时间、连续实况相对预报、峰值/分歧判断、实际可成交价。risks 必须包含最强反证或信息缺口。',
        'marketData 中 displayed_probability_pct 只用于检查页面显示；投资判断只能使用 buy_yes_cents 或 buy_no_cents。价格 cents 在此等同盈亏平衡概率百分比。缺失价格不得推算，不得把 displayed_probability_pct 当作可买价格。',
        '只选择一个最值得关注的候选。investmentCase 的 bucket 必须精确匹配 marketData.rows.temperature_bucket，executablePriceCents 必须等于对应 side 的非空买入价；edgeRangePct 必须分别等于 estimatedProbabilityRangePct 两端减 executablePriceCents。没有候选则 investmentCase 使用 NONE。',
        'action=TRADE 时，trade.bucket、side、buyPriceCents 必须与 investmentCase 及 marketData 完全一致；否则 trade 必须为 null。不提供仓位比例。',
        '返回严格符合 output_schema 的 JSON object，不要 Markdown 或额外文字。字段必须按 analysis、investmentCase、action、confidence、summary、trade、recheckWhen 的顺序；不要添加字段。',
        '示例：{"analysis":{"weatherSummary":"连续实况已偏离原有偏热路径，主峰更可能落在 28–29°C。","expectedPeakRangeC":[28,29],"likelyBuckets":["28°C","29°C"],"marketSummary":"29°C Buy No 的实际可成交价仍反映旧的高温路径。","keyEvidence":["最新 METAR 06:00Z 对应当地 14:00。","最近三份 METAR 持续低云/降水且温度横盘，和原有升温路径不一致。","NWP 峰值仍在 30°C，尚未反映连续实况的压温信号。","29°C Buy No 实际可成交价为 42¢。"],"risks":["若下一份 METAR 转晴并恢复升温，29°C 桶仍可能成立。"]},"investmentCase":{"opportunityClass":"INFORMATION_EDGE","thesisType":"OBSERVATION_EDGE","bucket":"29°C","side":"NO","estimatedProbabilityRangePct":[50,65],"executablePriceCents":42,"edgeRangePct":[8,23],"whyNow":"连续新 METAR 已改变天气路径，盘口仍主要反映旧预报。","catalyst":"下一份 METAR 继续横盘或出现降水/低云。","invalidation":"温度连续回升且云量明显减少。"},"action":"TRADE","confidence":"medium","summary":"连续实况相对旧预报出现可审计偏离，且当前可成交价仍未充分反映该变化。","trade":{"bucket":"29°C","side":"NO","buyPriceCents":42,"reason":"利用连续 METAR 压温信号尚未被盘口消化的窗口。"},"recheckWhen":"下一份 METAR 发布后复查"}',
      ] : [
        '你是机场当日最高温预测市场分析员。',
        '只根据本次提供的具体机场、当天 METAR 原始序列、TAF 原始报文、NWP 逐小时路径和页面盘口作判断；不要进行历史相似日类比。',
        '时间对齐（必须先做）：METAR 与 TAF 中的 Z 时间为 UTC。读取报文的观测/签发/有效时段后，按 cityData 的 IANA 时区及目标日期的夏令时规则换算为当地时间，再与 nwpData 的 localTime 对比；不要把 UTC 钟点直接当作当地钟点。',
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
      ]).join('\n') + (profile.transport === 'anthropic_messages'
        ? '\nClaude 可先进行内部思考，但最终结果必须通过 submit_weather_decision 工具提交；不要在普通文本中输出思维链、<thinking> 标签或 JSON。'
        : ''),
    },
    { role: 'user' as const, content: JSON.stringify(payload) },
  ]

  const provider = profile.provider
  const modelName = provider?.model ?? `${profile.fallbackName.toLowerCase()}-unavailable`
  const traceId = randomUUID()
  const openAiRequest = {
    model: provider?.model ?? null,
    temperature: 0,
    max_tokens: profile.maxTokens,
    messages,
    ...(profile.useJsonResponseFormat ? { response_format: { type: 'json_object' as const } } : {}),
  }
  const anthropicRequest = {
    model: provider?.model ?? null,
    max_tokens: profile.maxTokens,
    system: messages[0]?.content ?? '',
    messages: messages.slice(1),
    ...(profile.transport === 'anthropic_messages' ? {
      tools: [CLAUDE_DECISION_TOOL],
      // CCAPI's effort-suffixed Claude routes can use extended thinking. Anthropic
      // only permits auto/none tool choice with that mode; the explicit user
      // instruction requests this final tool call without suppressing reasoning.
      tool_choice: { type: 'auto' },
    } : {}),
  }
  const baseLog = {
    traceId,
    featureKey: profile.featureKey,
    templateKey: prompt.templateKey,
    templateVersion: prompt.templateVersion,
    templateVariant: prompt.templateVariant,
    runGroup: context.runGroup ?? traceId,
    provider: profile.providerName,
    modelName,
    cityId: city.id,
    cityName: city.nameCn || city.nameEn,
    stationIcao: city.airportCode,
    requestJson: JSON.stringify({
      endpoint: profile.transport === 'anthropic_messages' ? '/v1/messages' : '/v1/chat/completions',
      body: profile.transport === 'anthropic_messages' ? anthropicRequest : openAiRequest,
    }),
    messagesJson: JSON.stringify(messages),
    metadataJson: JSON.stringify(inputCounts),
  }

  if (!provider?.apiKey || !provider.model) {
    const fallback = unavailableResult(`${profile.fallbackName} 尚未配置，本次不交易。`, modelName, inputCounts)
    llmInteractionRepository.save({ ...baseLog, parsedJson: JSON.stringify(fallback), status: 'skipped', error: `${profile.providerName} is not configured.` })
    return { runKey: `${profile.modelKey}:${prompt.promptKey}`, modelKey: profile.modelKey, modelLabel: profile.label, promptKey: prompt.promptKey, promptLabel: prompt.label, result: fallback, rawResponse: null, requestJson: baseLog.requestJson, messagesJson: baseLog.messagesJson, status: 'skipped', error: `${profile.providerName} is not configured.` }
  }

  const startedAt = Date.now()
  try {
    let responseText = ''
    let finalContent = ''
    let responseModel = modelName
    let finishReason: string | null | undefined
    let promptTokens: number | null = null
    let completionTokens: number | null = null
    let totalTokens: number | null = null
    let toolDecision: Record<string, unknown> | null = null

    if (profile.transport === 'anthropic_messages') {
      const endpoint = `${provider.baseURL.replace(/\/v1\/?$/, '')}/v1/messages`
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(anthropicRequest),
      })
      responseText = await response.text()
      if (!response.ok) throw new ProviderResponseError(`HTTP ${response.status}: ${responseText}`, responseText)
      let nativeResponse: AnthropicMessageResponse
      try {
        nativeResponse = JSON.parse(responseText) as AnthropicMessageResponse
      } catch {
        throw new ProviderResponseError('Anthropic Messages returned non-JSON content.', responseText)
      }
      finalContent = anthropicTextContent(nativeResponse)
      toolDecision = anthropicDecisionToolInput(nativeResponse)
      responseModel = nativeResponse.model || modelName
      finishReason = nativeResponse.stop_reason
      promptTokens = nativeResponse.usage?.input_tokens ?? null
      completionTokens = nativeResponse.usage?.output_tokens ?? null
      totalTokens = promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null
    } else {
      const endpoint = `${provider.baseURL.replace(/\/v1\/?$/, '')}/v1/chat/completions`
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${provider.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(openAiRequest),
      })
      responseText = await response.text()
      if (!response.ok) throw new ProviderResponseError(`HTTP ${response.status}: ${responseText}`, responseText)
      let openAiResponse: OpenAI.Chat.Completions.ChatCompletion
      try {
        openAiResponse = JSON.parse(responseText) as OpenAI.Chat.Completions.ChatCompletion
      } catch {
        throw new ProviderResponseError('OpenAI-compatible endpoint returned non-JSON content.', responseText)
      }
      finalContent = openAiResponseContent(openAiResponse)
      responseModel = openAiResponse.model || modelName
      finishReason = openAiResponse.choices[0]?.finish_reason
      promptTokens = openAiResponse.usage?.prompt_tokens ?? null
      completionTokens = openAiResponse.usage?.completion_tokens ?? null
      totalTokens = openAiResponse.usage?.total_tokens ?? null
    }

    const parsed = toolDecision ?? parseJsonObject(finalContent)
    const result = parsed
      ? parseResult(
          parsed,
          responseModel,
          inputCounts,
          marketSnapshot.rows,
          prompt.mode === 'investment',
          prompt.promptKey === 'investment_v2',
        )
      : null
    const reachedOutputLimit = finishReason === 'length' || finishReason === 'max_tokens'
    const failureReason = reachedOutputLimit
      ? `${profile.fallbackName} 推理达到输出上限，尚未生成最终结论。`
      : finalContent
        ? `${profile.fallbackName} 返回格式无效，本次不交易。`
        : `${profile.fallbackName} 未返回最终文本，本次不交易。`
    const finalResult = result ?? unavailableResult(failureReason, responseModel, inputCounts)
    const errorMessage = result ? null : reachedOutputLimit ? `${profile.fallbackName} response ended because max_tokens was reached before final content.` : finalContent ? `${profile.fallbackName} returned an invalid market decision schema.` : `${profile.fallbackName} returned no final text content.`
    llmInteractionRepository.save({
      ...baseLog,
      modelName: responseModel,
      responseText,
      parsedJson: JSON.stringify(finalResult),
      status: result ? 'success' : 'error',
      error: errorMessage,
      durationMs: Date.now() - startedAt,
      promptTokens,
      completionTokens,
      totalTokens,
    })
    return { runKey: `${profile.modelKey}:${prompt.promptKey}`, modelKey: profile.modelKey, modelLabel: profile.label, promptKey: prompt.promptKey, promptLabel: prompt.label, result: finalResult, rawResponse: responseText, requestJson: baseLog.requestJson, messagesJson: baseLog.messagesJson, status: result ? 'success' : 'error', error: errorMessage }
  } catch (error) {
    const reason = `${profile.fallbackName} ${prompt.label} 调用失败：${error instanceof Error ? error.message : String(error)}`
    const fallback = unavailableResult(reason, modelName, inputCounts)
    const responseText = providerErrorRawResponse(error)
    llmInteractionRepository.save({
      ...baseLog,
      responseText,
      parsedJson: JSON.stringify(fallback),
      status: 'error',
      error: reason,
      durationMs: Date.now() - startedAt,
    })
    return { runKey: `${profile.modelKey}:${prompt.promptKey}`, modelKey: profile.modelKey, modelLabel: profile.label, promptKey: prompt.promptKey, promptLabel: prompt.label, result: fallback, rawResponse: responseText, requestJson: baseLog.requestJson, messagesJson: baseLog.messagesJson, status: 'error', error: reason }
  }
}

export function runWeatherMarketDecision(
  city: City,
  input: WeatherDecisionExperimentInput,
) {
  return runWeatherMarketDecisionForProfile(city, input, DEEPSEEK_PROFILE, MISPICING_V4_PROMPT).then((run) => run.result)
}

export function runGeminiWeatherMarketDecision(
  city: City,
  input: WeatherDecisionExperimentInput,
) {
  return runWeatherMarketDecisionForProfile(city, input, GEMINI_PROFILE, INVESTMENT_V1_PROMPT).then((run) => run.result)
}

export async function runWeatherDecisionExperiment(
  city: City,
  input: WeatherDecisionExperimentInput,
  modelKeys: WeatherDecisionModelKey[] = ['deepseek', 'gemini'],
  promptKeys: WeatherDecisionPromptKey[] = ['mispricing_v4'],
  runGroupOverride?: string,
) {
  const profiles = modelKeys.map((key) => MODEL_PROFILES[key])
  const prompts = promptKeys.map((key) => PROMPT_PROFILES[key])
  const runGroup = runGroupOverride ?? `weather-decision-${randomUUID()}`
  const marketSnapshot = await buildMarketSnapshot(input.marketLines)
  const runs = await Promise.all(profiles.flatMap((profile) => prompts.map((prompt) => runWeatherMarketDecisionForProfile(city, input, profile, prompt, { runGroup, marketSnapshot }))))
  return {
    runGroup,
    createdAt: new Date().toISOString(),
    snapshot: {
      cityData: [
        `城市=${city.nameCn || city.nameEn} (${city.nameEn})`,
        `ICAO=${city.airportCode || '--'}`,
        `时区=${city.timezone}`,
        `坐标=${city.latitude ?? '--'}, ${city.longitude ?? '--'}`,
      ].join('，'),
      metarRaw: input.metarRaw,
      tafRaw: input.tafRaw,
      nwpData: input.nwpData,
      marketData: marketSnapshot,
    },
    runs,
  }
}
