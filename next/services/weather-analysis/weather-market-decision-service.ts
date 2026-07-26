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

// The experiment only needs a compact structured decision. A bounded response
// keeps long-running tasks from monopolizing the user's network and machine.
const MAX_COMPLETION_TOKENS = 16000
const MAX_EXPERIMENT_CONCURRENCY = 2

type BookTop = { bestAsk: number | null }

export type WeatherDecisionExperimentInput = {
  metarRaw: string[]
  metarData?: Array<{
    rawText: string
    observedAtUtc?: string | null
    observedAtLocal?: string | null
    temperatureC?: number | null
    dewpointC?: number | null
  }>
  tafRaw: string[]
  nwpData: WeatherMarketNwpInput[]
  marketLines: WeatherMarketLine[]
}

export type WeatherDecisionModelKey = 'deepseek' | 'gemini' | 'gpt_56_sol' | 'claude_opus_46_high' | 'grok_45'
export type WeatherDecisionPromptKey = 'investment_v2' | 'investment_v3' | 'investment_v4' | 'investment_v5'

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

type DualAnchorRow = {
  bucket: string
  temperatureC: number
  displayedProbabilityPct: number
  buyYesCents: number | null
  buyNoCents: number | null
}

type DualAnchorMarket = {
  title: string
  selection: 'adjacent_pair' | 'top_two_fallback'
  anchors: [DualAnchorRow, DualAnchorRow]
  combinedDisplayedProbabilityPct: number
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

const CLAUDE_OPUS_5_PROFILE: DecisionProfile = {
  // Keep the legacy modelKey/featureKey so existing experiment history and API payloads remain compatible.
  modelKey: 'claude_opus_46_high',
  label: 'Claude Opus 5',
  featureKey: 'weather_analysis.market_claude_opus_46_high_decision',
  provider: agentConfig.llm.CCAPI_CLAUDE_OPUS_5,
  providerName: 'CCAPI_CLAUDE_OPUS_5',
  fallbackName: 'Claude Opus 5',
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
  claude_opus_46_high: CLAUDE_OPUS_5_PROFILE,
  grok_45: GROK_45_PROFILE,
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

const INVESTMENT_V4_PROMPT: DecisionPromptProfile = {
  promptKey: 'investment_v4',
  label: '升温链 v4',
  templateKey: 'weather_market_thermal_chain',
  templateVersion: 'template-2',
  templateVariant: 'airport-weather-thermal-chain-v4',
  mode: 'investment',
}

const INVESTMENT_V5_PROMPT: DecisionPromptProfile = {
  promptKey: 'investment_v5',
  label: '双锚研究 v5',
  templateKey: 'weather_market_dual_anchor',
  templateVersion: 'template-1',
  templateVariant: 'airport-weather-dual-anchor-v5',
  mode: 'investment',
}

const PROMPT_PROFILES: Record<WeatherDecisionPromptKey, DecisionPromptProfile> = {
  investment_v2: INVESTMENT_V2_PROMPT,
  investment_v3: INVESTMENT_V3_PROMPT,
  investment_v4: INVESTMENT_V4_PROMPT,
  investment_v5: INVESTMENT_V5_PROMPT,
}

function finiteNumber(value: unknown) {
  if (value === null || value === undefined || value === '') return null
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

// ─── Thermal Ledger (v4) ─────────────────────────────────────────────────────

type ThermalLedgerNwpModel = {
  label: string
  freshness: string | null | undefined
  modelTempAtObservationC: number | null
  observationResidualC: number | null
  modelDayPeakC: number | null
  modelDayPeakLocalTime: string | null
  modelFuturePeakC: number | null
  modelFuturePeakLocalTime: string | null
  modelRemainingWarmingC: number | null
  observationToModelFuturePeakC: number | null
  residualAdjustedFuturePeakC: number | null
  cloudCoverAtObservationPct: number | null
  cloudCoverAtPeakPct: number | null
  cloudCoverChangeToPeakPct: number | null
  maxPrecipUntilPeakMm: number | null
  windDirectionAtObservationDeg: number | null
  windDirectionAtPeakDeg: number | null
  windDirectionChangeToPeakDeg: number | null
  windSpeedAtObservationKph: number | null
  windSpeedAtPeakKph: number | null
}

type ThermalLedgerDisruptiveSignal = {
  signal: string
  state: 'active' | 'recent'
  reportsInRecentWindow: number
  consecutiveFromLatest: number
  lastObservedAtUtc: string | null
  lastObservedAtLocal: string | null
}

type ThermalMetarSample = {
  rawText: string
  temperatureC: number | null
  dewpointC: number | null
  observedAtUtc: string | null
  observedAtLocal: string | null
  observedAtMs: number | null
  signals: string[]
}

type ThermalLedger = {
  observedMaxC: number | null
  currentTempC: number | null
  metarCount: number
  latestObservedAtUtc: string | null
  latestObservedAtLocal: string | null
  recentMetarCount: number
  recentSpanMinutes: number | null
  warmingRateCPerHour: number | null
  warmingDelta30mC: number | null
  warmingDelta60mC: number | null
  warmingDelta120mC: number | null
  clearReportStreak: number
  disruptiveSignals: ThermalLedgerDisruptiveSignal[]
  recoverySignals: string[]
  nwpModels: ThermalLedgerNwpModel[]
  consensusPeakRangeC: [number | null, number | null]
  residualAdjustedPeakRangeC: [number | null, number | null]
  deadBuckets: string[]
  liveBuckets: string[]
}

function extractMetarTempC(rawText: string): number | null {
  const match = rawText.match(/\s(M?\d{2})\/(M?\d{2})[\s=]/)
  if (!match) return null
  const token = match[1]
  const n = Number(token.startsWith('M') ? `-${token.slice(1)}` : token)
  return Number.isFinite(n) ? n : null
}

function extractMetarDisruptors(rawText: string): string[] {
  const signals = new Set<string>()
  const tokens = rawText.toUpperCase().replace(/=$/, '').split(/\s+/)
  for (const token of tokens) {
    if (/^(?:\+|-|VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP)(?:DZ|RA|SN|SG|PL|GR|GS)?$/.test(token)) {
      signals.add('precipitation')
    }
    if (/^(?:\+|-)?(?:VC)?TS(?:RA|SN|GR|GS)?$/.test(token) || token === 'VCTS') {
      signals.add('thunderstorm')
    }
    if (token === 'VCSH') signals.add('precipitation')
    if (/^(?:MI|BC|PR|FZ)?FG$/.test(token) || /^(BR|HZ|FU|VA|DU|SA)$/.test(token)) {
      signals.add('visibility-reduction')
    }
    const cloud = token.match(/^(BKN|OVC|VV)(\d{3}|\/\/\/)(?:CB|TCU)?$/)
    if (cloud) {
      signals.add('significant-cloud')
      const baseHundredsFeet = Number(cloud[2])
      if (cloud[1] === 'VV' || (Number.isFinite(baseHundredsFeet) && baseHundredsFeet <= 30)) {
        signals.add('low-cloud')
      }
    }
    if (/(CB|TCU)$/.test(token)) signals.add('convective-cloud')
  }
  return Array.from(signals)
}

function resolveMetarObservedAtUtc(rawText: string, now: Date) {
  const match = rawText.match(/(?:^|\s)(\d{2})(\d{2})(\d{2})Z(?:\s|$)/)
  if (!match) return null
  const day = Number(match[1])
  const hour = Number(match[2])
  const minute = Number(match[3])
  const candidates = [-1, 0, 1].flatMap((monthOffset) => {
    const candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, day, hour, minute))
    return candidate.getUTCDate() === day ? [candidate] : []
  })
  const nearest = candidates.sort((left, right) =>
    Math.abs(left.getTime() - now.getTime()) - Math.abs(right.getTime() - now.getTime()))[0]
  return nearest && Math.abs(nearest.getTime() - now.getTime()) <= 36 * 3_600_000 ? nearest : null
}

function formatLocalTimestamp(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  const hour = read('hour') === '24' ? '00' : read('hour')
  return `${read('year')}-${read('month')}-${read('day')} ${hour}:${read('minute')}`
}

function localTimestampMs(value: string | null | undefined) {
  if (!value) return null
  const match = value.match(/(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/)
  if (!match) return null
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]))
  return Number.isFinite(ms) ? ms : null
}

function buildMetarSamples(city: City, input: WeatherDecisionExperimentInput, now: Date): ThermalMetarSample[] {
  const structured: NonNullable<WeatherDecisionExperimentInput['metarData']> = input.metarData?.length
    ? input.metarData
    : input.metarRaw.map((rawText) => ({ rawText }))
  return structured
    .map((row, originalIndex) => {
      const parsedUtc = row.observedAtUtc ? new Date(row.observedAtUtc) : resolveMetarObservedAtUtc(row.rawText, now)
      const validUtc = parsedUtc && Number.isFinite(parsedUtc.getTime()) ? parsedUtc : null
      return {
        rawText: row.rawText,
        temperatureC: typeof row.temperatureC === 'number' && Number.isFinite(row.temperatureC)
          ? row.temperatureC
          : extractMetarTempC(row.rawText),
        dewpointC: typeof row.dewpointC === 'number' && Number.isFinite(row.dewpointC) ? row.dewpointC : null,
        observedAtUtc: validUtc?.toISOString() ?? row.observedAtUtc ?? null,
        observedAtLocal: row.observedAtLocal ?? (validUtc ? formatLocalTimestamp(validUtc, city.timezone) : null),
        observedAtMs: validUtc?.getTime() ?? null,
        signals: extractMetarDisruptors(row.rawText),
        originalIndex,
      }
    })
    .sort((left, right) => {
      if (left.observedAtMs !== null && right.observedAtMs !== null) return right.observedAtMs - left.observedAtMs
      if (left.observedAtMs !== null) return -1
      if (right.observedAtMs !== null) return 1
      return left.originalIndex - right.originalIndex
    })
    .map(({ originalIndex: _originalIndex, ...row }) => row)
}

function warmingSlopeCPerHour(samples: ThermalMetarSample[]) {
  const timed = samples.filter((sample): sample is ThermalMetarSample & { observedAtMs: number; temperatureC: number } =>
    sample.observedAtMs !== null && sample.temperatureC !== null)
  if (timed.length < 2) return null
  const latestMs = timed[0].observedAtMs
  const recent = timed.filter((sample) => latestMs - sample.observedAtMs <= 90 * 60_000)
  if (recent.length < 2) return null
  const oldestMs = recent[recent.length - 1].observedAtMs
  if (latestMs - oldestMs < 20 * 60_000) return null
  const originMs = oldestMs
  const xs = recent.map((sample) => (sample.observedAtMs - originMs) / 3_600_000)
  const ys = recent.map((sample) => sample.temperatureC)
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length
  const denominator = xs.reduce((sum, value) => sum + (value - meanX) ** 2, 0)
  if (denominator === 0) return null
  const slope = xs.reduce((sum, value, index) => sum + (value - meanX) * (ys[index] - meanY), 0) / denominator
  return Number(slope.toFixed(2))
}

function warmingDeltaNear(samples: ThermalMetarSample[], targetMinutes: number, toleranceMinutes: number) {
  const latest = samples.find((sample) => sample.observedAtMs !== null && sample.temperatureC !== null)
  if (!latest || latest.observedAtMs === null || latest.temperatureC === null) return null
  const candidates = samples
    .filter((sample) => sample.observedAtMs !== null && sample.temperatureC !== null && sample.observedAtMs < latest.observedAtMs!)
    .map((sample) => ({
      sample,
      elapsedMinutes: (latest.observedAtMs! - sample.observedAtMs!) / 60_000,
    }))
    .filter((item) => Math.abs(item.elapsedMinutes - targetMinutes) <= toleranceMinutes)
    .sort((left, right) => Math.abs(left.elapsedMinutes - targetMinutes) - Math.abs(right.elapsedMinutes - targetMinutes))
  const older = candidates[0]?.sample
  return older?.temperatureC === null || older?.temperatureC === undefined
    ? null
    : Number((latest.temperatureC - older.temperatureC).toFixed(1))
}

function angularDifference(left: number | null | undefined, right: number | null | undefined) {
  if (left == null || right == null) return null
  const difference = Math.abs(left - right) % 360
  return Math.min(difference, 360 - difference)
}

// Returns true if a bucket's maximum possible value is strictly below the floor
function isBucketDeadYes(label: string, observedMaxC: number): boolean {
  const norm = label.toLowerCase().replace(/−/g, '-')
  const numberPattern = '[+-]?\\d+(?:\\.\\d+)?'
  const range = norm.match(new RegExp(`(${numberPattern})\\s*(?:°\\s*[cf])?\\s*(?:-|–|—|to|至)\\s*(${numberPattern})`))
  const first = norm.match(new RegExp(numberPattern))
  const firstNumber = first ? Number(first[0]) : null
  if (firstNumber === null || !Number.isFinite(firstNumber)) return false
  // "X or below" / "X or less" patterns: entire bucket is ≤ X
  if (/or below|or less|or lower|及以下|或以下/.test(norm)) return firstNumber < observedMaxC
  // "X or above" / "≥X" patterns: can never be dead
  if (/or above|or more|or higher|及以上|或以上/.test(norm)) return false
  // Range "A-B": dead if upper bound < observedMaxC
  if (range) return Math.max(Number(range[1]), Number(range[2])) < observedMaxC
  // Exact "X°C": dead if X < observedMaxC
  return firstNumber < observedMaxC
}

function buildThermalLedger(
  city: City,
  input: WeatherDecisionExperimentInput,
  marketSnapshot: MarketSnapshot,
  now = new Date(),
): ThermalLedger {
  const metarSamples = buildMetarSamples(city, input, now)
  const metarTemps = metarSamples.map((sample) => sample.temperatureC).filter((value): value is number => value !== null)
  const observedMaxC = metarTemps.length ? Math.max(...metarTemps) : null
  const latestSample = metarSamples.find((sample) => sample.temperatureC !== null) ?? metarSamples[0] ?? null
  const currentTempC = latestSample?.temperatureC ?? null
  const latestMs = latestSample?.observedAtMs ?? null
  const recentSamples = latestMs === null
    ? metarSamples.slice(0, 4)
    : metarSamples.filter((sample) => sample.observedAtMs !== null && latestMs - sample.observedAtMs <= 120 * 60_000)
  const recentSignals = Array.from(new Set(recentSamples.flatMap((sample) => sample.signals)))
  const disruptiveSignals = recentSignals.map((signal): ThermalLedgerDisruptiveSignal => {
    const matching = recentSamples.filter((sample) => sample.signals.includes(signal))
    let consecutiveFromLatest = 0
    for (const sample of recentSamples) {
      if (!sample.signals.includes(signal)) break
      consecutiveFromLatest += 1
    }
    const last = matching[0] ?? null
    return {
      signal,
      state: recentSamples[0]?.signals.includes(signal) ? 'active' : 'recent',
      reportsInRecentWindow: matching.length,
      consecutiveFromLatest,
      lastObservedAtUtc: last?.observedAtUtc ?? null,
      lastObservedAtLocal: last?.observedAtLocal ?? null,
    }
  })
  const latestSignals = new Set(recentSamples[0]?.signals ?? [])
  const recoverySignals = recentSignals
    .filter((signal) => !latestSignals.has(signal))
    .map((signal) => `${signal}-ended`)
  let clearReportStreak = 0
  const blockingSignals = new Set([
    'precipitation',
    'thunderstorm',
    'visibility-reduction',
    'significant-cloud',
    'low-cloud',
    'convective-cloud',
  ])
  for (const sample of metarSamples) {
    if (sample.signals.some((signal) => blockingSignals.has(signal))) break
    clearReportStreak += 1
  }
  const latestLocalMs = localTimestampMs(latestSample?.observedAtLocal)

  const nwpModels: ThermalLedgerNwpModel[] = input.nwpData.map((model) => {
    const hourly = model.hourly ?? []
    const timedHourly = hourly.map((point) => ({ point, localMs: localTimestampMs(point.localTime) }))
    const aligned = latestLocalMs === null
      ? null
      : timedHourly
          .filter((item): item is typeof item & { localMs: number } => item.localMs !== null)
          .sort((left, right) => Math.abs(left.localMs - latestLocalMs) - Math.abs(right.localMs - latestLocalMs))[0] ?? null
    const dayPeak = hourly
      .filter((point) => point.temperatureC !== null)
      .sort((left, right) => (right.temperatureC ?? -999) - (left.temperatureC ?? -999))[0] ?? null
    const futureHourly = latestLocalMs === null
      ? hourly
      : timedHourly.filter((item) => item.localMs !== null && item.localMs >= latestLocalMs - 30 * 60_000).map((item) => item.point)
    const futurePeak = futureHourly
      .filter((point) => point.temperatureC !== null)
      .sort((left, right) => (right.temperatureC ?? -999) - (left.temperatureC ?? -999))[0] ?? null
    const untilPeak = futurePeak
      ? futureHourly.filter((point) => {
          const pointMs = localTimestampMs(point.localTime)
          const peakMs = localTimestampMs(futurePeak.localTime)
          return pointMs !== null && peakMs !== null && pointMs <= peakMs
        })
      : []
    const modelTempAtObservationC = aligned?.point.temperatureC ?? null
    const modelFuturePeakC = futurePeak?.temperatureC ?? null
    const observationResidualC = currentTempC !== null && modelTempAtObservationC !== null
      ? Number((currentTempC - modelTempAtObservationC).toFixed(1))
      : null
    const maxPrecipUntilPeak = untilPeak
      .map((point) => point.precipitationMm)
      .filter((value): value is number => value !== null && value !== undefined)

    return {
      label: model.label,
      freshness: model.freshness,
      modelTempAtObservationC,
      observationResidualC,
      modelDayPeakC: dayPeak?.temperatureC ?? null,
      modelDayPeakLocalTime: dayPeak?.localTime ?? null,
      modelFuturePeakC,
      modelFuturePeakLocalTime: futurePeak?.localTime ?? null,
      modelRemainingWarmingC: modelFuturePeakC !== null && modelTempAtObservationC !== null
        ? Number((modelFuturePeakC - modelTempAtObservationC).toFixed(1))
        : null,
      observationToModelFuturePeakC: modelFuturePeakC !== null && currentTempC !== null
        ? Number((modelFuturePeakC - currentTempC).toFixed(1))
        : null,
      residualAdjustedFuturePeakC: modelFuturePeakC !== null && observationResidualC !== null
        ? Number(Math.max(observedMaxC ?? -Infinity, modelFuturePeakC + observationResidualC).toFixed(1))
        : null,
      cloudCoverAtObservationPct: aligned?.point.cloudCoverPct ?? null,
      cloudCoverAtPeakPct: futurePeak?.cloudCoverPct ?? null,
      cloudCoverChangeToPeakPct: aligned?.point.cloudCoverPct != null && futurePeak?.cloudCoverPct != null
        ? Number((futurePeak.cloudCoverPct - aligned.point.cloudCoverPct).toFixed(1))
        : null,
      maxPrecipUntilPeakMm: maxPrecipUntilPeak.length ? Math.max(...maxPrecipUntilPeak) : null,
      windDirectionAtObservationDeg: aligned?.point.windDirectionDeg ?? null,
      windDirectionAtPeakDeg: futurePeak?.windDirectionDeg ?? null,
      windDirectionChangeToPeakDeg: angularDifference(
        aligned?.point.windDirectionDeg,
        futurePeak?.windDirectionDeg,
      ),
      windSpeedAtObservationKph: aligned?.point.windSpeedKph ?? null,
      windSpeedAtPeakKph: futurePeak?.windSpeedKph ?? null,
    }
  })

  const validPeaks = nwpModels.map((model) => model.modelFuturePeakC).filter((peak): peak is number => peak !== null)
  const consensusPeakRangeC: [number | null, number | null] = validPeaks.length > 0
    ? [Math.min(...validPeaks), Math.max(...validPeaks)]
    : [null, null]
  const residualAdjustedPeaks = nwpModels
    .map((model) => model.residualAdjustedFuturePeakC)
    .filter((peak): peak is number => peak !== null)
  const residualAdjustedPeakRangeC: [number | null, number | null] = residualAdjustedPeaks.length
    ? [Math.min(...residualAdjustedPeaks), Math.max(...residualAdjustedPeaks)]
    : [null, null]

  const deadBuckets: string[] = []
  const liveBuckets: string[] = []
  for (const row of marketSnapshot.rows) {
    if (observedMaxC !== null && isBucketDeadYes(row.temperature_bucket, observedMaxC)) {
      deadBuckets.push(row.temperature_bucket)
    } else {
      liveBuckets.push(row.temperature_bucket)
    }
  }

  return {
    observedMaxC,
    currentTempC,
    metarCount: metarSamples.filter((sample) => sample.temperatureC !== null).length,
    latestObservedAtUtc: latestSample?.observedAtUtc ?? null,
    latestObservedAtLocal: latestSample?.observedAtLocal ?? null,
    recentMetarCount: recentSamples.filter((sample) => sample.temperatureC !== null).length,
    recentSpanMinutes: latestMs !== null && recentSamples.at(-1)?.observedAtMs !== null
      ? Number(((latestMs - (recentSamples.at(-1)?.observedAtMs ?? latestMs)) / 60_000).toFixed(1))
      : null,
    warmingRateCPerHour: warmingSlopeCPerHour(metarSamples),
    warmingDelta30mC: warmingDeltaNear(metarSamples, 30, 20),
    warmingDelta60mC: warmingDeltaNear(metarSamples, 60, 35),
    warmingDelta120mC: warmingDeltaNear(metarSamples, 120, 45),
    clearReportStreak,
    disruptiveSignals,
    recoverySignals,
    nwpModels,
    consensusPeakRangeC,
    residualAdjustedPeakRangeC,
    deadBuckets,
    liveBuckets,
  }
}

// ─────────────────────────────────────────────────────────────────────────────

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
      weatherState: { type: 'object', description: 'V2/V3: observedTrend, dominantMechanism, mechanismStatus, tafSignal, nwpSignal, relativeBias, evidence' },
      terminalForecast: { type: 'object', description: 'V2/V3: expectedPeakTimeLocal, expectedPeakRangeC, bucketProbabilities, mainScenario, alternativeScenario' },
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

function bucketTemperatureC(label: string): number | null {
  const match = label.replace(/−/g, '-').match(/[+-]?\d+(?:\.\d+)?/)
  return match ? finiteNumber(match[0]) : null
}

function selectDualAnchorMarket(snapshot: MarketSnapshot): DualAnchorMarket | null {
  const candidates = snapshot.rows.flatMap((row) => {
    const temperatureC = bucketTemperatureC(row.temperature_bucket)
    if (temperatureC === null || row.displayed_probability_pct === null) return []
    return [{
      bucket: row.temperature_bucket,
      temperatureC,
      displayedProbabilityPct: row.displayed_probability_pct,
      buyYesCents: row.buy_yes_cents,
      buyNoCents: row.buy_no_cents,
    }]
  })

  if (candidates.length < 2) return null

  const adjacentPairs: Array<[DualAnchorRow, DualAnchorRow]> = []
  for (let leftIndex = 0; leftIndex < candidates.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < candidates.length; rightIndex += 1) {
      const left = candidates[leftIndex]
      const right = candidates[rightIndex]
      if (Math.abs(Math.abs(left.temperatureC - right.temperatureC) - 1) <= 0.01) {
        adjacentPairs.push(left.temperatureC <= right.temperatureC ? [left, right] : [right, left])
      }
    }
  }

  const byCombinedProbability = (
    left: [DualAnchorRow, DualAnchorRow],
    right: [DualAnchorRow, DualAnchorRow],
  ) => (
    right[0].displayedProbabilityPct + right[1].displayedProbabilityPct
  ) - (
    left[0].displayedProbabilityPct + left[1].displayedProbabilityPct
  )

  const selected = adjacentPairs.sort(byCombinedProbability)[0] ?? (
    [...candidates]
      .sort((left, right) => right.displayedProbabilityPct - left.displayedProbabilityPct)
      .slice(0, 2)
      .sort((left, right) => left.temperatureC - right.temperatureC) as [DualAnchorRow, DualAnchorRow]
  )

  return {
    title: snapshot.title,
    selection: adjacentPairs.length > 0 ? 'adjacent_pair' : 'top_two_fallback',
    anchors: selected,
    combinedDisplayedProbabilityPct: Number((
      selected[0].displayedProbabilityPct + selected[1].displayedProbabilityPct
    ).toFixed(2)),
  }
}

function parseV5Result(
  parsed: Record<string, unknown>,
  modelName: string,
  inputCounts: WeatherMarketDecisionResult['inputCounts'],
  market: DualAnchorMarket | null,
): WeatherMarketDecisionResult | null {
  if (!market) return null

  const analysisText = textValue(parsed.analysis)
  const keyRisk = textValue(parsed.keyRisk)
  const bias = parsed.bias === 'HOTTER' || parsed.bias === 'COLDER' || parsed.bias === 'FAIR'
    ? parsed.bias
    : null
  const confidence = parsed.confidence === 'high' || parsed.confidence === 'medium' || parsed.confidence === 'low'
    ? parsed.confidence
    : null
  if (!analysisText || !keyRisk || !bias || !confidence) return null

  const requestedTrade = objectValue(parsed.trade)
  const requestedBucket = textValue(requestedTrade?.bucket)
  const requestedSide = requestedTrade?.side === 'YES' || requestedTrade?.side === 'NO'
    ? requestedTrade.side
    : null
  const selectedAnchor = market.anchors.find((anchor) => anchor.bucket === requestedBucket)
  const executablePriceCents = requestedSide === 'YES'
    ? selectedAnchor?.buyYesCents ?? null
    : requestedSide === 'NO'
      ? selectedAnchor?.buyNoCents ?? null
      : null
  const tradeRequested = parsed.trade !== null && parsed.trade !== undefined
  const validTrade = requestedTrade !== null &&
    selectedAnchor !== undefined &&
    requestedSide !== null &&
    executablePriceCents !== null
  const executableTrade = validTrade ? {
    bucket: requestedBucket,
    side: requestedSide as 'YES' | 'NO',
    buyPriceCents: executablePriceCents as number,
  } : null
  const validationNote = tradeRequested && !validTrade
    ? '模型选择的桶、方向或买入价不可执行，服务端已降级为 NO_TRADE。'
    : ''
  const summary = validationNote ? `${analysisText}\n\n${validationNote}` : analysisText
  const anchorSummary = market.anchors
    .map((anchor) => `${anchor.bucket}=${anchor.displayedProbabilityPct}%`)
    .join('，')

  return {
    analysis: {
      weatherSummary: analysisText,
      expectedPeakRangeC: [null, null],
      likelyBuckets: market.anchors.map((anchor) => anchor.bucket),
      marketSummary: `市场双锚：${anchorSummary}；判断=${bias}`,
      keyEvidence: [],
      risks: [keyRisk, ...(validationNote ? [validationNote] : [])],
    },
    investmentCase: executableTrade ? {
      opportunityClass: 'INFORMATION_EDGE',
      thesisType: 'OBSERVATION_EDGE',
      bucket: executableTrade.bucket,
      side: executableTrade.side,
      estimatedProbabilityRangePct: [null, null],
      executablePriceCents: executableTrade.buyPriceCents,
      edgeRangePct: [null, null],
      whyNow: analysisText,
      catalyst: '',
      invalidation: keyRisk,
    } : {
      opportunityClass: 'NONE',
      thesisType: 'NONE',
      bucket: '',
      side: null,
      estimatedProbabilityRangePct: [null, null],
      executablePriceCents: null,
      edgeRangePct: [null, null],
      whyNow: '',
      catalyst: '',
      invalidation: keyRisk,
    },
    decision: {
      action: executableTrade ? 'TRADE' : 'NO_TRADE',
      confidence,
      summary,
      recheckWhen: '',
    },
    trade: executableTrade ? {
      bucket: executableTrade.bucket,
      side: executableTrade.side,
      buyPriceCents: executableTrade.buyPriceCents,
      reason: analysisText,
    } : null,
    analyzedAt: new Date().toISOString(),
    modelName,
    source: 'llm',
    inputCounts,
  }
}

function parseResult(
  parsed: Record<string, unknown>,
  modelName: string,
  inputCounts: WeatherMarketDecisionResult['inputCounts'],
  marketRows: Array<{ temperature_bucket: string; buy_yes_cents: number | null; buy_no_cents: number | null }>,
  requireInvestmentCase = false,
  requireTerminalForecast = false,
  requireCompleteTerminalForecast = false,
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
  if (requireCompleteTerminalForecast && !hasCompleteTerminalDistribution) return null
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

function applyV4TradeGate(
  result: WeatherMarketDecisionResult,
  thermalLedger: ThermalLedger,
  tafCount: number,
): WeatherMarketDecisionResult {
  const deadBucketSet = new Set(thermalLedger.deadBuckets)
  const originalProbabilities = result.terminalForecast?.bucketProbabilities ?? []
  const removedDeadProbability = originalProbabilities.reduce(
    (sum, row) => sum + (deadBucketSet.has(row.bucket) ? row.probabilityPct : 0),
    0,
  )
  const liveProbabilityTotal = originalProbabilities.reduce(
    (sum, row) => sum + (deadBucketSet.has(row.bucket) ? 0 : row.probabilityPct),
    0,
  )
  let correctedResult = result
  if (removedDeadProbability > 0.01 && result.terminalForecast && liveProbabilityTotal > 0) {
    const normalized = originalProbabilities.map((row) => ({
      ...row,
      probabilityPct: deadBucketSet.has(row.bucket)
        ? 0
        : Number(((row.probabilityPct / liveProbabilityTotal) * 100).toFixed(4)),
    }))
    const normalizedTotal = normalized.reduce((sum, row) => sum + row.probabilityPct, 0)
    const lastLiveIndex = normalized.findLastIndex((row) => !deadBucketSet.has(row.bucket))
    if (lastLiveIndex >= 0) {
      normalized[lastLiveIndex] = {
        ...normalized[lastLiveIndex],
        probabilityPct: Number((normalized[lastLiveIndex].probabilityPct + 100 - normalizedTotal).toFixed(4)),
      }
    }
    correctedResult = {
      ...result,
      terminalForecast: {
        ...result.terminalForecast,
        bucketProbabilities: normalized,
      },
      analysis: {
        ...result.analysis,
        risks: [
          ...result.analysis.risks,
          `程序已将物理淘汰桶 ${thermalLedger.deadBuckets.join('、')} 的 ${removedDeadProbability.toFixed(2)}% 概率归零并重新归一化。`,
        ],
      },
    }
  }

  if (correctedResult.decision.action !== 'TRADE' || !correctedResult.trade) return correctedResult

  const hardFailures: string[] = []
  const watchFailures: string[] = []
  const edgeLow = correctedResult.investmentCase?.edgeRangePct[0]
  if (edgeLow === null || edgeLow === undefined || edgeLow < 8) {
    watchFailures.push(`保守 edge ${edgeLow ?? '未知'} 未达到 8 个百分点`)
  }
  if (thermalLedger.recentMetarCount < 2) {
    watchFailures.push('最近 120 分钟内不足两份可解析 METAR')
  }
  const usableNwpCount = thermalLedger.nwpModels.filter((model) => model.modelFuturePeakC !== null).length
  if (usableNwpCount === 0 && tafCount === 0) {
    watchFailures.push('除连续实况外缺少可用 NWP 或 TAF 证据族')
  }

  if (removedDeadProbability > 0.01) {
    hardFailures.push(`模型曾向已淘汰桶分配 ${removedDeadProbability.toFixed(2)}% YES 概率`)
  }
  if (correctedResult.trade.side === 'YES' && deadBucketSet.has(correctedResult.trade.bucket)) {
    hardFailures.push(`所选 YES 桶 ${correctedResult.trade.bucket} 已被实况最高温淘汰`)
  }
  const selectedBucketProbability = correctedResult.terminalForecast?.bucketProbabilities
    .find((row) => row.bucket === correctedResult.trade?.bucket)?.probabilityPct
  const selectedSideProbability = selectedBucketProbability === undefined
    ? null
    : correctedResult.trade.side === 'YES'
      ? selectedBucketProbability
      : 100 - selectedBucketProbability
  const probabilityRange = correctedResult.investmentCase?.estimatedProbabilityRangePct
  const probabilityLow = probabilityRange?.[0] ?? null
  const probabilityHigh = probabilityRange?.[1] ?? null
  if (
    selectedSideProbability === null ||
    probabilityLow === null ||
    probabilityHigh === null ||
    selectedSideProbability < probabilityLow ||
    selectedSideProbability > probabilityHigh
  ) {
    hardFailures.push('归一化后的所选 side 概率不再落在投资概率区间内')
  }

  const failures = [...hardFailures, ...watchFailures]
  if (!failures.length) return correctedResult
  const downgradedAction: WeatherMarketDecisionResult['decision']['action'] =
    hardFailures.length ? 'NO_TRADE' : 'WATCH'
  return {
    ...correctedResult,
    decision: {
      ...correctedResult.decision,
      action: downgradedAction,
      summary: `V4 程序准入未通过：${failures.join('；')}。模型原结论：${correctedResult.decision.summary}`,
    },
    trade: null,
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
  const isDualAnchorV5 = prompt.promptKey === 'investment_v5'
  const dualAnchorMarket = isDualAnchorV5 ? selectDualAnchorMarket(marketSnapshot) : null
  const useAnthropicDecisionTool = profile.transport === 'anthropic_messages' && !isDualAnchorV5
  const inputCounts = {
    metar: input.metarRaw.length,
    taf: isDualAnchorV5 ? 0 : input.tafRaw.length,
    nwp: input.nwpData.length,
    market: dualAnchorMarket?.anchors.length ?? marketSnapshot.rows.length,
  }
  const requiresTerminalDistribution = prompt.promptKey === 'investment_v2' || prompt.promptKey === 'investment_v3' || prompt.promptKey === 'investment_v4'
  const thermalLedger = prompt.promptKey === 'investment_v4' ? buildThermalLedger(city, input, marketSnapshot) : null
  const payload = {
    task: isDualAnchorV5
      ? '围绕市场当前锚定的两个温度桶，独立研究今天机场最高温更可能偏热、偏冷还是已经充分定价，并判断当前实际买入价是否值得交易'
      : prompt.promptKey === 'investment_v4'
      ? '读取 thermalLedger（服务端按真实报文时间预计算的升温链量化状态），结合 METAR 实况、TAF 转折和 NWP 路径，形成覆盖全部互斥温度桶且合计 100% 的终局概率；随后读取实际可成交价格，用保守 edge 门槛筛选可执行的即时交易机会。deadBuckets 中的桶已被实况物理淘汰，其 YES 概率必须为 0'
      : prompt.promptKey === 'investment_v3'
      ? '先在不看盘口的情况下用连续 METAR 验证或推翻 TAF/NWP 路径，形成覆盖全部互斥温度桶且合计 100% 的终局概率；随后读取实际可成交价格，用当前已经可见的路径证据筛选一个满足保守 edge 门槛的即时交易机会，不得仅因下一份 METAR 会增加确认而等待'
      : prompt.promptKey === 'investment_v2'
      ? '先在不看盘口的情况下判断实况走势、主导天气机制以及 TAF/NWP 路径是否正被验证或推翻，形成所有互斥温度桶的终局概率；随后比较实际可成交价格，筛选一个最有投资价值的机会'
      : prompt.mode === 'investment'
      ? '先独立判断指定机场当日最高温的概率分布，再从高胜率确认、信息优势、赔率不对称或等待触发等方向筛选可投资机会；目标不是寻找或证明市场错价'
      : '判断指定机场当日最高温的合理分布，并检查当前温度盘口是否存在值得交易的错价',
    output_schema: isDualAnchorV5 ? {
      analysis: '自由中文分析字符串',
      bias: 'HOTTER | COLDER | FAIR',
      trade: 'null，或 {bucket, side=YES|NO}；bucket 只能是两个锚点之一',
      confidence: 'high | medium | low',
      keyRisk: '最可能推翻结论的一项风险',
    } : {
      analysis: '必须首先输出对象：weatherSummary, expectedPeakRangeC=[number|null,number|null], likelyBuckets=string[], marketSummary, keyEvidence=string[], risks=string[]；keyEvidence 按“本地时间对齐、实况与预报核验、模型/峰值判断、可成交盘口比较”的顺序给出 3–6 条简短且可核验的事实。不得输出逐步思维链或未提供数据的推断。',
      ...(requiresTerminalDistribution ? {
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
    ...(isDualAnchorV5 ? { decisionTimeUtc: new Date().toISOString() } : {}),
    cityData: [
      `城市=${city.nameCn || city.nameEn} (${city.nameEn})`,
      `国家=${city.country || city.countryEn}`,
      `机场=${city.airportName || '--'}`,
      `ICAO=${city.airportCode || '--'}`,
      `时区=${city.timezone}`,
      `坐标=${city.latitude ?? '--'}, ${city.longitude ?? '--'}`,
    ].join('，'),
    metarRaw: input.metarRaw.filter((report) => report.trim().length > 0),
    ...(!isDualAnchorV5 ? { tafRaw: input.tafRaw.filter((report) => report.trim().length > 0) } : {}),
    nwpData: input.nwpData,
    marketData: isDualAnchorV5 ? dualAnchorMarket : marketSnapshot,
    ...(thermalLedger ? { thermalLedger } : {}),
    ...(useAnthropicDecisionTool ? {
      finalSubmissionInstruction: '完成内部分析后，必须且只能调用一次 submit_weather_decision 工具来提交最终结构化决策。不要把最终答案写在普通文本中。',
    } : {}),
  }
  const messages = [
    {
      role: 'system' as const,
      content: (isDualAnchorV5 ? [
        '你是机场当日最高温预测市场研究员。',
        '结合机场位置、当地季节与当前时刻、今天的连续 METAR、完整 NWP 路径，以及市场当前主要锚定的两个温度桶和实际买入价，独立研究今天的温度演变。找出真正决定最终最高温的气象事实或矛盾，判断市场锚定是否合理、结果更可能比锚定偏热还是偏冷，以及是否存在值得投资的一侧。',
        '不要逐项复述数据，也不要机械服从任何单个模型。用气象知识解释实况为何增强或削弱某条路径；只使用输入中存在的事实，推断须明确为推断。没有明显价格优势时 trade 返回 null。',
        '返回严格 JSON：analysis 为自由中文分析；bias 只能是 HOTTER、COLDER 或 FAIR；trade 为 null，或 {"bucket":"两个锚点之一","side":"YES或NO"}；confidence 为 high、medium 或 low；keyRisk 为最可能推翻结论的一项风险。不要输出 Markdown 或额外字段。',
      ] : prompt.promptKey === 'investment_v4' ? [
        '你是机场当日最高温预测市场的升温链分析师。payload 中已包含服务端预计算的 thermalLedger。observedMaxC 是当日已经实现的最高温地板；deadBuckets 是已被实况物理淘汰的 YES 桶；liveBuckets 是仍可能成立的桶。',
        '只使用本次输入的事实。缺失信息写"未知"，不得补造天气数据或结算规则。',
        '',
        '# 决策流程',
        '1. 时间对齐：按 cityData 时区将 METAR/TAF 的 UTC 时间换算为当地时间，与 nwpData.localTime 和 thermalLedger 的时刻对齐。',
        '2. 升温链评估（暂时忽略 marketData）：以 thermalLedger 为量化基准。warmingRateCPerHour 是按实际报文时间回归得到的近 90 分钟升温斜率，warmingDelta30mC/60mC/120mC 是接近对应时间跨度的实况温差；不得把报文条数当成固定时间间隔。disruptiveSignals 只表示最近 120 分钟的云雨/能见度信号，state=active 表示最新报文仍存在，state=recent 表示近期出现但最新报文已消失；recoverySignals 和 clearReportStreak 用于识别转晴或降水结束。',
        '3. NWP 路径解释：对每个模型，modelRemainingWarmingC=模型未来峰值减模型在最新实况时刻的温度；observationResidualC=最新实况减模型同时刻温度；residualAdjustedFuturePeakC=把当前残差平移到模型未来峰值后的参考值。三者含义不同，不得把“实况领先模型”误算成模型仍需额外升温。结合从当前至峰值的云量、降水和风向变化判断当前残差更可能持续、扩大还是回归。',
        '4. 概率阶段：根据升温链评估生成 terminalForecast.bucketProbabilities，必须覆盖 marketData.rows 全部互斥桶，名称精确匹配，合计 100%；deadBuckets 的 probabilityPct 必须为 0。用相邻桶和尾部桶表达替代路径，不得把 residualAdjustedFuturePeakC 当成确定峰值。',
        '5. 价格阶段：冻结概率后才读取 buy_yes_cents/buy_no_cents。不得根据价格反向修改天气概率。',
        '',
        '# 交易门槛（全部满足才能 TRADE）',
        '- 至少两个独立证据族：连续 METAR 实况 / NWP 对齐 / TAF 转折各为一族，必须有连续实况作为其中一族',
        '- edgeRangePct 保守端（low）≥ 8 个百分点',
        '- opportunityClass 为 HIGH_PROBABILITY 或 INFORMATION_EDGE',
        '以上任一不满足则 WATCH 或 NO_TRADE。WATCH 只用于"候选方向已存在，但保守 edge 尚不足"；必须说明缺口。',
        '',
        '# 输出要求',
        '严格按 output_schema 顺序输出：weatherState → terminalForecast → analysis → investmentCase → action → confidence → summary → trade → recheckWhen。',
        'analysis.keyEvidence 写 3-6 条可审计事实，依次覆盖：当地时间对齐、升温链 thermalLedger 摘要（地板/剩余升温/模型共识）、连续实况与模型的偏差、可成交价格比较。',
        'confidence 表示分析可靠度（高=多源一致且时效可靠；中=方向一致但有实质不确定性；低=数据不足或机制不明），不是事件胜率。',
        '不输出 Markdown、思维链或额外字段。',
      ] : prompt.promptKey === 'investment_v3' ? [
        '你是机场当日最高温预测市场的实时路径验证与投资决策分析师。只使用本次输入，在当前时点判断是否存在一个可执行交易；不追求无法可靠支持的 0.1°C 精度，也不为产生交易而制造确定性。',
        '缺失信息写“未知”。不得补造天气数据、模型身份、历史规律、市场规则或结算边界。',
        '',
        '# 决策流程',
        '1. 时间对齐：把 METAR/TAF 的 UTC 时间按 cityData 时区和目标日期换算为机场当地时间，再与 nwpData.localTime、决策时刻和预计峰值时段对齐；无法可靠换算时降低 confidence。',
        '2. 天气阶段：暂时忽略 marketData 的全部概率与价格。以 NWP 为初始路径、TAF 为天气转折预期、连续 METAR 为实时验证；比较温度差、升温斜率、云、风和天气现象，判断主导机制及路径相对 NWP 中位是上移、下移还是不变。连续趋势优先于单条报文；机制必须有输入证据。',
        '3. 概率阶段：根据天气证据生成 terminalForecast。bucketProbabilities 必须逐一覆盖 marketData.rows 的全部 temperature_bucket，名称精确匹配、不得遗漏或新增、各项为 0-100 且合计 100%。用相邻桶和尾部桶概率表达距峰值、模型分歧、桶边界和替代路径风险。',
        '4. 价格阶段：冻结上述概率后才读取 buy_yes_cents 和 buy_no_cents，逐一比较可成交 side。displayed_probability_pct 仅供页面核对，缺失买入价不得推算；不得根据盘口反向修改天气概率。',
        '',
        '# 交易判断',
        'YES 的分布点值等于该桶 probabilityPct；NO 等于 100-probabilityPct。所选 side 的分布点值必须落在 estimatedProbabilityRangePct 内，edgeRangePct 必须精确等于该区间两端减 executablePriceCents。',
        '仅当以下条件全部满足时 TRADE：至少两个独立证据族支持结论（连续 METAR、TAF 验证、NWP 对齐分别计为证据族）；实际买入价存在；最强反证已计入概率区间；保守概率下界减买入价至少 8 个百分点；opportunityClass 为 HIGH_PROBABILITY 或 INFORMATION_EDGE。',
        'WATCH 只用于已经存在候选方向，但尚缺的关键证据可能使保守 edge 降到 8 个百分点以下；必须说明缺口及其可能改变哪条路径。不得仅因天气仍可能变化、NWP 有一般性分歧、风险不为零或下一份 METAR 会增加确认而等待。',
        '当前没有 side 达到保守 edge，盘口已充分反映天气路径，或缺少可成交价时 NO_TRADE。高概率共识确认也可交易，不要求必须偏离旧预期。',
        'action=TRADE 时，trade 与 investmentCase 的 bucket、side、价格必须一致；其他 action 的 trade 必须为 null。只选择一个最佳候选。',
        '',
        '# 输出要求',
        '严格按 output_schema 输出 weatherState、terminalForecast、analysis、investmentCase、action、confidence、summary、trade、recheckWhen。',
        'weatherState 简洁说明当前趋势、主导机制、TAF 转折验证、NWP 对齐和相对偏差；terminalForecast 给出当地峰值时段、粗粒度峰值区间、完整桶概率、主路径和最强替代路径。',
        'analysis.keyEvidence 写 3-6 条可审计事实，至少覆盖当地时间、连续实况、TAF/NWP 路径和实际买入价；risks 写当前最强反证，并说明它如何进入概率分布或区间。',
        'investmentCase 的概率区间使用约 5-10 个百分点的粗粒度。TRADE 的 catalyst 写已经发生的触发，recheckWhen 只是交易后的监控；WATCH 的 catalyst/recheckWhen 才写尚待发生的关键验证。',
        'confidence 表示分析可靠度而非事件胜率：时间可靠且多源一致为 high，方向一致但有实质不确定性为 medium，实况不足、机制不明或证据冲突为 low。',
        '不要输出 Markdown、思维链、额外字段或输入中不存在的事实。',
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
      ]).join('\n') + (useAnthropicDecisionTool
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
    ...(useAnthropicDecisionTool ? {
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
      toolDecision = useAnthropicDecisionTool ? anthropicDecisionToolInput(nativeResponse) : null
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
    const rawResult = parsed
      ? isDualAnchorV5
        ? parseV5Result(parsed, responseModel, inputCounts, dualAnchorMarket)
        : parseResult(
            parsed,
            responseModel,
            inputCounts,
            marketSnapshot.rows,
            prompt.mode === 'investment',
            requiresTerminalDistribution,
            prompt.promptKey === 'investment_v4',
          )
      : null
    const result = rawResult && prompt.promptKey === 'investment_v4' && thermalLedger
      ? applyV4TradeGate(rawResult, thermalLedger, input.tafRaw.length)
      : rawResult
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

export async function runWeatherDecisionExperiment(
  city: City,
  input: WeatherDecisionExperimentInput,
  modelKeys: WeatherDecisionModelKey[] = ['deepseek', 'gemini'],
  promptKeys: WeatherDecisionPromptKey[] = ['investment_v2'],
  runGroupOverride?: string,
) {
  const profiles = modelKeys.map((key) => MODEL_PROFILES[key])
  const prompts = promptKeys.map((key) => PROMPT_PROFILES[key])
  const runGroup = runGroupOverride ?? `weather-decision-${randomUUID()}`
  const marketSnapshot = await buildMarketSnapshot(input.marketLines)
  const tasks = profiles.flatMap((profile) =>
    prompts.map((prompt) => () =>
      runWeatherMarketDecisionForProfile(city, input, profile, prompt, { runGroup, marketSnapshot }),
    ),
  )
  const runs: DecisionRunOutput[] = []
  let nextTaskIndex = 0
  const worker = async () => {
    while (true) {
      const taskIndex = nextTaskIndex++
      if (taskIndex >= tasks.length) return
      runs[taskIndex] = await tasks[taskIndex]()
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(MAX_EXPERIMENT_CONCURRENCY, tasks.length) }, worker),
  )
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
