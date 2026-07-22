import OpenAI from 'openai'
import { randomUUID } from 'crypto'

import { agentConfig } from '@/agent/config'
import type { City } from '@/app/weatherlist/types'
import { llmInteractionRepository } from '@/database/repositories/llm-interaction-repository'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const METAR_HISTORY_HOURS = 168
const DAY_START_MINUTE = 5 * 60
const DAY_END_MINUTE = 19 * 60
const MAX_REFERENCE_GAP_MINUTES = 75
const LLM_FEATURE_KEY = 'weather_analysis.metar_analogy'
const LLM_TEMPLATE_KEY = 'metar_analogy'
type MetarAnalogyTemplateVersion = 'template-1' | 'template-2' | 'template-3'

type OrderBookLevel = {
  price: number
  size: number
}

type OrderBookContext = {
  assetId: string
  timestamp: string | null
  bestBid: number | null
  bestAsk: number | null
  bids: OrderBookLevel[]
  asks: OrderBookLevel[]
  minOrderSize: number | null
  tickSize: number | null
  lastTradePrice: number | null
  error?: string | null
}

type MarketLineContext = {
  marketId?: string | null
  eventTitle?: string | null
  label: string
  question?: string | null
  yesAssetId?: string | null
  noAssetId?: string | null
  yesPrice?: number | null
  noPrice?: number | null
  lastTradePrice?: number | null
  yesBestAsk?: number | null
  volume?: number | null
  liquidity?: number | null
  acceptingOrders?: boolean | null
  updatedAt?: string | null
  yesOrderBook?: OrderBookContext | null
  noOrderBook?: OrderBookContext | null
}

type NwpModelContext = {
  label: string
  peakTempC?: number | null
  peakTime?: string | null
  currentToPeakDeltaC?: number | null
  countdownLabel?: string | null
  expired?: boolean | null
  freshness?: string | null
  hourly?: Array<{
    localTime: string
    temperatureC: number | null
  }>
}

type TafContext = {
  issueAtUtc?: string | null
  issueAtLocal?: string | null
  validFromLocal?: string | null
  validToLocal?: string | null
  rawText?: string | null
}

type AviationMetarRecord = {
  reportTime?: string
  rawOb?: string
  temp?: number
  dewp?: number
  wdir?: number
  wspd?: number
  visib?: string
  altim?: number
  cover?: string
  clouds?: Array<{ cover?: string; base?: number }>
}

type NormalizedMetarRow = {
  observed_at_utc: string
  observed_at_local: string
  localDate: string
  localMinute: number
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  wind_dir_deg: number | null
  wind_speed_mps: number | null
  visibility: string | null
  altimeter_hpa: number | null
  cover: string | null
  weather: string[]
  clouds: string[]
  raw_text: string
}

type DayCandidate = {
  date: string
  morningCount: number
  referenceTime: string
  referenceTempC: number
  morningStartTempC: number | null
  warmingSoFarC: number | null
  latestDewpointC: number | null
  latestSpreadC: number | null
  latestWindDirDeg: number | null
  latestWindSpeedMps: number | null
  pressureTrendHpa: number | null
  weather: string[]
  clouds: string[]
  afternoonPeakTempC: number | null
  afternoonPeakTime: string | null
  actualRemainingDeltaC: number | null
  similarityScore: number | null
  deterministicReason: string
  excludedReason: string | null
}

export type MetarAnalogyResult = {
  summary: string
  estimateDeltaC: number | null
  estimateRangeLowC: number | null
  estimateRangeHighC: number | null
  confidence: '高' | '中' | '低'
  similarDays: Array<{
    date: string
    similarity: string
    actualDeltaC: number | null
    reason: string
  }>
  excludedDays: Array<{
    date: string
    reason: string
  }>
  risks: string[]
  rawMetarFindings?: string[]
  todayContext?: {
    stationAndClimate: string
    localTimeStage: 'morning' | 'noon' | 'afternoon' | 'late_afternoon' | 'evening' | 'unknown'
    heatingWindowAssessment: string
    currentTrendAssessment: string
    physicalUpsideC: string
  } | null
  tradeWeatherVerdict?: 'support_upside' | 'against_upside' | 'neutral' | 'no_trade'
  edgeQuality?: 'strong' | 'medium' | 'weak' | 'none'
  keyLineAssessment?: Array<{
    line: string
    neededRiseC: number | null
    weatherDifficulty: 'easy' | 'borderline' | 'hard' | 'unknown'
    comment: string
  }>
  noTradeReasons?: string[]
  evidenceFor?: string[]
  evidenceAgainst?: string[]
  watchItems?: string[]
  todayMechanism?: {
    type: 'clear_heating' | 'cloud_limited' | 'precip_limited' | 'wind_shift_limited' | 'humid_limited' | 'uncertain'
    evidence: string[]
  } | null
  historicalJudgements?: Array<{
    date: string
    actualDeltaC: number | null
    mechanismMatch: 'strong' | 'partial' | 'weak' | 'exclude'
    weight: 'high' | 'medium' | 'low' | 'zero'
    evidence: string
    useInEstimate: string
  }>
  scenario?: {
    main: string
    low: string
    high: string
  } | null
  templateComparison?: {
    stance: 'more_conservative' | 'similar' | 'more_aggressive'
    reason: string
  } | null
  semanticAdjustments?: Array<{
    date: string
    action: 'support' | 'downweight' | 'exclude'
    metarEvidence: string
    effect: string
  }>
  t3Assessment?: {
    weatherAssessment: {
      summary: string
      remainingWarmingRangeC: [number | null, number | null]
      likelyBuckets: string[]
      keyEvidence: string[]
      mainUncertainties: string[]
    }
    opportunity: {
      bucket: string
      side: 'YES' | 'NO'
      executablePrice: number | null
      reason: string
    } | null
    decision: {
      action: 'TRADE' | 'WATCH' | 'NO_TRADE'
      confidence: 'high' | 'medium' | 'low'
      reason: string
      recheckWhen: string
    }
  } | null
  methodNote: string
  analyzedAt: string
  modelName: string
  source: 'llm' | 'fallback'
  rowCount: number
  candidateCount: number
  current: {
    localDate: string
    referenceTime: string
    tempC: number | null
    dewpointC: number | null
    spreadC: number | null
  }
}

function parseSignedMetarNumber(token: string) {
  const normalized = token.startsWith('M') ? `-${token.slice(1)}` : token
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

function parseMetarTemperaturePair(rawText: string) {
  const match = rawText.match(/\s(M?\d{2})\/(M?\d{2})\s/)
  if (!match) return { temp_c: null, dewpoint_c: null, spread_c: null }
  const tempC = parseSignedMetarNumber(match[1])
  const dewpointC = parseSignedMetarNumber(match[2])
  return {
    temp_c: tempC,
    dewpoint_c: dewpointC,
    spread_c: tempC !== null && dewpointC !== null ? Number((tempC - dewpointC).toFixed(1)) : null,
  }
}

function parseRawWeather(rawText: string) {
  return rawText
    .split(/\s+/)
    .filter((token) => /^[-+]?((?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS))+$/.test(token))
}

function parseRawClouds(rawText: string) {
  return rawText.split(/\s+/).filter((token) => /^(FEW|SCT|BKN|OVC|NSC|NCD|SKC|CLR|CAVOK)\d{0,3}/.test(token))
}

function getLocalParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const hour = lookup.hour === '24' ? 0 : Number(lookup.hour)
  const minute = Number(lookup.minute)
  return {
    date: `${lookup.year}-${lookup.month}-${lookup.day}`,
    hour,
    minute,
    label: `${lookup.year}-${lookup.month}-${lookup.day} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    localMinute: hour * 60 + minute,
  }
}

function normalizeRecord(record: AviationMetarRecord, timezone: string): NormalizedMetarRow | null {
  if (!record.reportTime || !record.rawOb) return null
  const date = new Date(record.reportTime)
  if (Number.isNaN(date.getTime())) return null
  const local = getLocalParts(date, timezone)
  const temps = parseMetarTemperaturePair(record.rawOb)
  const tempC = typeof record.temp === 'number' && Number.isFinite(record.temp) ? record.temp : temps.temp_c
  const dewpointC = typeof record.dewp === 'number' && Number.isFinite(record.dewp) ? record.dewp : temps.dewpoint_c
  return {
    observed_at_utc: date.toISOString(),
    observed_at_local: local.label,
    localDate: local.date,
    localMinute: local.localMinute,
    temp_c: tempC,
    dewpoint_c: dewpointC,
    spread_c: tempC !== null && dewpointC !== null ? Number((tempC - dewpointC).toFixed(1)) : temps.spread_c,
    wind_dir_deg: typeof record.wdir === 'number' && Number.isFinite(record.wdir) ? record.wdir : null,
    wind_speed_mps: typeof record.wspd === 'number' && Number.isFinite(record.wspd) ? record.wspd : null,
    visibility: record.visib ?? null,
    altimeter_hpa: typeof record.altim === 'number' && Number.isFinite(record.altim) ? record.altim : null,
    cover: record.cover ?? null,
    weather: parseRawWeather(record.rawOb),
    clouds: parseRawClouds(record.rawOb),
    raw_text: record.rawOb,
  }
}

async function fetchMetarHistory(airportCode: string, timezone: string) {
  const url = `${AVIATION_METAR_URL}?ids=${encodeURIComponent(airportCode)}&format=json&hours=${METAR_HISTORY_HOURS}`
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`AviationWeather returned ${response.status}`)
  const payload = (await response.json()) as AviationMetarRecord[]
  return payload
    .map((record) => normalizeRecord(record, timezone))
    .filter((row): row is NormalizedMetarRow => Boolean(row))
    .sort((left, right) => left.observed_at_utc.localeCompare(right.observed_at_utc))
}

function latestAtOrBefore(rows: NormalizedMetarRow[], minute: number) {
  const candidates = rows.filter((row) => row.localMinute <= minute && row.temp_c !== null)
  return candidates.at(-1) ?? null
}

function numericDiff(left: number | null, right: number | null, weight: number, cap: number) {
  if (left === null || right === null) return 0
  return Math.min(Math.abs(left - right) * weight, cap)
}

function windDirectionDiff(left: number | null, right: number | null) {
  if (left === null || right === null) return 0
  const diff = Math.abs(left - right) % 360
  return Math.min(diff, 360 - diff)
}

function hasSuppressingWeather(weather: string[]) {
  return weather.some((token) => /TS|RA|SH|DZ|FG|BR|HZ|SQ/.test(token))
}

function buildDayCandidate(date: string, rows: NormalizedMetarRow[], referenceMinute: number, current: DayCandidate | null): DayCandidate {
  const daytimeRows = rows.filter((row) => row.localMinute >= DAY_START_MINUTE && row.localMinute <= DAY_END_MINUTE)
  const morningRows = daytimeRows.filter((row) => row.localMinute <= referenceMinute)
  const reference = latestAtOrBefore(morningRows, referenceMinute)
  const morningStart = morningRows.find((row) => row.temp_c !== null) ?? null
  const afternoonRows = daytimeRows.filter((row) => row.localMinute >= referenceMinute && row.temp_c !== null)
  const peak = afternoonRows.reduce<NormalizedMetarRow | null>((best, row) => {
    if (row.temp_c === null) return best
    if (!best || best.temp_c === null || row.temp_c > best.temp_c) return row
    return best
  }, null)
  const latestWithPressure = morningRows.filter((row) => row.altimeter_hpa !== null)
  const weather = Array.from(new Set(morningRows.flatMap((row) => row.weather)))
  const clouds = Array.from(new Set(morningRows.flatMap((row) => row.clouds.length ? row.clouds : row.cover ? [row.cover] : [])))
  const referenceGap = reference ? referenceMinute - reference.localMinute : null
  const warmingSoFarC =
    reference?.temp_c !== null && reference?.temp_c !== undefined && morningStart?.temp_c !== null && morningStart?.temp_c !== undefined
      ? Number((reference.temp_c - morningStart.temp_c).toFixed(1))
      : null
  const actualRemainingDeltaC =
    reference?.temp_c !== null && reference?.temp_c !== undefined && peak?.temp_c !== null && peak?.temp_c !== undefined
      ? Number((peak.temp_c - reference.temp_c).toFixed(1))
      : null
  const excludedReason =
    !reference
      ? '同一上午时刻附近没有可用温度'
      : referenceGap !== null && referenceGap > MAX_REFERENCE_GAP_MINUTES
        ? '同一上午时刻前最近温度间隔过大'
        : !peak
          ? '同一时刻之后没有可用下午温度'
          : hasSuppressingWeather(weather)
            ? '上午已有降水、雷暴、雾霾或阵性天气，作为升温类比需降权'
            : null

  const candidate: DayCandidate = {
    date,
    morningCount: morningRows.length,
    referenceTime: reference?.observed_at_local ?? '',
    referenceTempC: reference?.temp_c ?? NaN,
    morningStartTempC: morningStart?.temp_c ?? null,
    warmingSoFarC,
    latestDewpointC: reference?.dewpoint_c ?? null,
    latestSpreadC: reference?.spread_c ?? null,
    latestWindDirDeg: reference?.wind_dir_deg ?? null,
    latestWindSpeedMps: reference?.wind_speed_mps ?? null,
    pressureTrendHpa:
      latestWithPressure.length >= 2 && latestWithPressure[0].altimeter_hpa !== null && latestWithPressure.at(-1)?.altimeter_hpa !== null
        ? Number((latestWithPressure.at(-1)!.altimeter_hpa! - latestWithPressure[0].altimeter_hpa).toFixed(1))
        : null,
    weather,
    clouds,
    afternoonPeakTempC: peak?.temp_c ?? null,
    afternoonPeakTime: peak?.observed_at_local ?? null,
    actualRemainingDeltaC,
    similarityScore: null,
    deterministicReason: '',
    excludedReason,
  }

  if (!current || !reference || !peak) return candidate

  const penalty =
    numericDiff(candidate.referenceTempC, current.referenceTempC, 4, 18) +
    numericDiff(candidate.warmingSoFarC, current.warmingSoFarC, 5, 16) +
    numericDiff(candidate.latestDewpointC, current.latestDewpointC, 2, 10) +
    numericDiff(candidate.latestSpreadC, current.latestSpreadC, 2, 10) +
    numericDiff(candidate.latestWindSpeedMps, current.latestWindSpeedMps, 2, 8) +
    Math.min(windDirectionDiff(candidate.latestWindDirDeg, current.latestWindDirDeg) / 20, 8) +
    numericDiff(candidate.pressureTrendHpa, current.pressureTrendHpa, 2, 8) +
    (hasSuppressingWeather(candidate.weather) ? 12 : 0)
  const score = Math.max(0, Math.round(100 - penalty))
  candidate.similarityScore = score
  candidate.deterministicReason = `温度差${Math.abs(candidate.referenceTempC - current.referenceTempC).toFixed(0)}℃，上午升温差${Math.abs((candidate.warmingSoFarC ?? 0) - (current.warmingSoFarC ?? 0)).toFixed(1)}℃，风速差${Math.abs((candidate.latestWindSpeedMps ?? 0) - (current.latestWindSpeedMps ?? 0)).toFixed(1)}。`
  return candidate
}

function groupByDate(rows: NormalizedMetarRow[]) {
  const groups = new Map<string, NormalizedMetarRow[]>()
  for (const row of rows) {
    const group = groups.get(row.localDate) ?? []
    group.push(row)
    groups.set(row.localDate, group)
  }
  return groups
}

function buildRawMetarByDay(groups: Map<string, NormalizedMetarRow[]>) {
  return Object.fromEntries(
    Array.from(groups.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([date, rows]) => [
        date,
        rows
          .filter((row) => row.localMinute >= DAY_START_MINUTE && row.localMinute <= DAY_END_MINUTE)
          .map((row) => ({
            observed_at_local: row.observed_at_local,
            observed_at_utc: row.observed_at_utc,
            temp_c: row.temp_c,
            dewpoint_c: row.dewpoint_c,
            raw_text: row.raw_text,
          })),
      ]),
  )
}

function weightedQuantile(items: Array<{ value: number; weight: number }>, quantile: number) {
  const valid = items
    .filter((item) => Number.isFinite(item.value) && Number.isFinite(item.weight) && item.weight > 0)
    .sort((left, right) => left.value - right.value)
  if (!valid.length) return null
  const totalWeight = valid.reduce((sum, item) => sum + item.weight, 0)
  const threshold = totalWeight * quantile
  let cumulative = 0
  for (const item of valid) {
    cumulative += item.weight
    if (cumulative >= threshold) return Number(item.value.toFixed(1))
  }
  return Number(valid.at(-1)!.value.toFixed(1))
}

function candidateWeight(day: DayCandidate, currentDate: string) {
  if (day.actualRemainingDeltaC === null || day.similarityScore === null) return 0
  const scoreWeight = Math.pow(Math.max(day.similarityScore, 0) / 100, 3)
  const currentMs = Date.parse(`${currentDate}T00:00:00Z`)
  const dayMs = Date.parse(`${day.date}T00:00:00Z`)
  const ageDays = Number.isFinite(currentMs) && Number.isFinite(dayMs) ? Math.max(0, Math.round((currentMs - dayMs) / 86_400_000)) : 3
  const recencyWeight = Math.max(0.65, 1 - ageDays * 0.05)
  const weatherPenalty = hasSuppressingWeather(day.weather) ? 0.45 : 1
  return scoreWeight * recencyWeight * weatherPenalty
}

function formatMaybeNumber(value: number | null) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '--'
}

function getLocalTimeStage(referenceTime: string): NonNullable<MetarAnalogyResult['todayContext']>['localTimeStage'] {
  const match = referenceTime.match(/(?:T|\s)(\d{2}):(\d{2})/)
  const hour = match ? Number(match[1]) : NaN
  if (!Number.isFinite(hour)) return 'unknown'
  if (hour < 10) return 'morning'
  if (hour < 13) return 'noon'
  if (hour < 16) return 'afternoon'
  if (hour < 19) return 'late_afternoon'
  return 'evening'
}

function parseCelsiusLine(label: string) {
  const match = label.match(/(-?\d+(?:\.\d+)?)\s*°?\s*C/i)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) ? value : null
}

function buildFallbackKeyLineAssessment(
  marketLines: MarketLineContext[],
  currentTempC: number | null,
  rangeHigh: number | null,
): NonNullable<MetarAnalogyResult['keyLineAssessment']> {
  return marketLines.slice(0, 6).map((line) => {
    const targetC = parseCelsiusLine(line.label)
    const neededRiseC = targetC !== null && currentTempC !== null ? Number((targetC - currentTempC).toFixed(1)) : null
    const weatherDifficulty: NonNullable<MetarAnalogyResult['keyLineAssessment']>[number]['weatherDifficulty'] =
      neededRiseC === null || rangeHigh === null
        ? 'unknown'
        : neededRiseC <= 0
          ? 'easy'
          : neededRiseC <= rangeHigh
            ? 'borderline'
            : 'hard'
    return {
      line: line.label,
      neededRiseC,
      weatherDifficulty,
      comment:
        neededRiseC === null
          ? '暂未从盘口标签解析出摄氏度门槛，只能作为盘口上下文。'
          : neededRiseC <= 0
            ? '当前 METAR 温度已达到或超过该线，天气难度主要取决于结算口径和后续回落风险。'
            : rangeHigh !== null && neededRiseC <= rangeHigh
              ? '需要的剩余升温仍落在服务端情景上沿内，属于边缘可达。'
              : '需要的剩余升温高于当前服务端情景上沿，天气上偏困难。',
    }
  })
}

function buildFallbackResult(
  city: City,
  rows: NormalizedMetarRow[],
  current: DayCandidate,
  candidates: DayCandidate[],
  modelName: string,
  marketLines: MarketLineContext[] = [],
  nwpModels: NwpModelContext[] = [],
): MetarAnalogyResult {
  const weighted = candidates
    .filter((day) => !day.excludedReason && day.actualRemainingDeltaC !== null && day.similarityScore !== null)
    .map((day) => ({ day, weight: candidateWeight(day, current.date) }))
    .filter((item) => item.weight > 0)
    .sort((left, right) => right.weight - left.weight)
  const weightedDeltas = weighted.map((item) => ({ value: item.day.actualRemainingDeltaC!, weight: item.weight }))
  const estimate = weightedQuantile(weightedDeltas, 0.5)
  const rangeLow = weightedQuantile(weightedDeltas, 0.2)
  const rangeHigh = weightedQuantile(weightedDeltas, 0.8)
  const usable = weighted.slice(0, 3).map((item) => item.day)
  const currentTempC = Number.isFinite(current.referenceTempC) ? current.referenceTempC : null
  const localTimeStage = getLocalTimeStage(current.referenceTime)
  const lateWindow = localTimeStage === 'late_afternoon' || localTimeStage === 'evening'
  const suppressingCurrentWeather = hasSuppressingWeather(current.weather)
  const nwpUpsides = nwpModels
    .map((model) => model.currentToPeakDeltaC)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const nwpPositiveCount = nwpUpsides.filter((value) => value > 0.5).length
  const tradeWeatherVerdict: NonNullable<MetarAnalogyResult['tradeWeatherVerdict']> =
    estimate === null
      ? 'no_trade'
      : suppressingCurrentWeather || (lateWindow && estimate <= 0.5)
        ? 'against_upside'
        : estimate >= 1.5 && nwpPositiveCount >= 2
          ? 'support_upside'
          : 'neutral'
  const edgeQuality: NonNullable<MetarAnalogyResult['edgeQuality']> =
    tradeWeatherVerdict === 'no_trade'
      ? 'none'
      : usable.length < 3
        ? 'weak'
        : tradeWeatherVerdict === 'support_upside' && nwpPositiveCount >= 2
          ? 'medium'
          : 'weak'
  const evidenceFor = [
    estimate !== null ? `近7天加权情景中枢剩余升温约 ${estimate.toFixed(1)}℃。` : '',
    nwpPositiveCount ? `${nwpPositiveCount} 个 NWP 曲线仍给出 0.5℃ 以上的当前至峰值空间。` : '',
  ].filter((item): item is string => Boolean(item))
  const evidenceAgainst = [
    lateWindow ? '当前已进入偏晚升温窗口，剩余日照/地面加热时间有限。' : '',
    suppressingCurrentWeather ? '当前或上午 METAR 出现降水、雷暴、雾霾等抑制升温信号。' : '',
    nwpUpsides.length && nwpPositiveCount === 0 ? 'NWP 曲线未显示明确剩余升温空间。' : '',
  ].filter((item): item is string => Boolean(item))
  return {
    summary: estimate === null ? `${city.nameCn || city.nameEn} 近7天可比样本不足，暂不形成剩余升温估计。` : `按近7天相似日的加权情景分布，当前之后剩余升温中枢约 ${estimate.toFixed(1)}℃。`,
    estimateDeltaC: estimate,
    estimateRangeLowC: rangeLow,
    estimateRangeHighC: rangeHigh,
    confidence: usable.length >= 3 ? '中' : '低',
    similarDays: usable.map((day) => ({
      date: day.date,
      similarity: day.similarityScore !== null ? `${day.similarityScore}/100` : '未知',
      actualDeltaC: day.actualRemainingDeltaC,
      reason: day.deterministicReason || '上午温度、露点、风和气压趋势相对接近。',
    })),
    excludedDays: candidates
      .filter((day) => day.excludedReason)
      .slice(0, 4)
      .map((day) => ({ date: day.date, reason: day.excludedReason ?? '不适合作为参考' })),
    risks: ['下午云量、降水、风向或冷空气突变会使近7天类比失效。'],
    rawMetarFindings: [],
    todayContext: {
      stationAndClimate: `${city.nameCn || city.nameEn} / ${city.airportCode}，${city.country || '未知国家'}。fallback 只使用同站 METAR、当前时段、NWP 摘要和盘口线，不做额外气候主观扩展。`,
      localTimeStage,
      heatingWindowAssessment: lateWindow ? '当前已接近或进入后半日升温窗口，继续显著升温需要强日照或晚峰支持。' : '当前仍处于可继续升温时段，但需要结合云雨、风和 NWP 峰值判断空间。',
      currentTrendAssessment: current.warmingSoFarC !== null ? `05:00 至当前已升温约 ${current.warmingSoFarC.toFixed(1)}℃。` : '今日 05:00 至当前升温幅度不足以稳定计算。',
      physicalUpsideC: estimate === null ? '可比样本不足，物理上行空间不形成数值判断。' : `服务端 fallback 给出的合理剩余升温区间约 ${formatMaybeNumber(rangeLow)}℃ 至 ${formatMaybeNumber(rangeHigh)}℃。`,
    },
    tradeWeatherVerdict,
    edgeQuality,
    keyLineAssessment: buildFallbackKeyLineAssessment(marketLines, currentTempC, rangeHigh),
    noTradeReasons: tradeWeatherVerdict === 'no_trade' ? ['可比样本不足或证据不完整，fallback 不支持形成交易天气 edge。'] : [],
    evidenceFor,
    evidenceAgainst,
    watchItems: ['等待下一条 METAR 验证温度是否继续抬升、云量/天气现象是否恶化。'],
    todayMechanism: null,
    historicalJudgements: [],
    scenario: null,
    templateComparison: null,
    semanticAdjustments: [],
    methodNote: '服务端先按同一机场近7天 METAR 对齐到当前上午时刻，再用相似度、近因权重和天气抑制信号形成剩余升温的加权情景分布；estimateDeltaC 取加权中位情景，不做简单平均。',
    analyzedAt: new Date().toISOString(),
    modelName,
    source: 'fallback',
    rowCount: rows.length,
    candidateCount: candidates.length,
    current: {
      localDate: current.date,
      referenceTime: current.referenceTime,
      tempC: Number.isFinite(current.referenceTempC) ? current.referenceTempC : null,
      dewpointC: current.latestDewpointC,
      spreadC: current.latestSpreadC,
    },
  }
}

function buildT3UnavailableResult(base: MetarAnalogyResult, reason: string): MetarAnalogyResult {
  return {
    ...base,
    summary: reason,
    confidence: '低',
    noTradeReasons: [reason],
    t3Assessment: {
      weatherAssessment: {
        summary: reason,
        remainingWarmingRangeC: [base.estimateRangeLowC, base.estimateRangeHighC],
        likelyBuckets: [],
        keyEvidence: [],
        mainUncertainties: [reason],
      },
      opportunity: null,
      decision: {
        action: 'NO_TRADE',
        confidence: 'low',
        reason,
        recheckWhen: '修复数据或模型响应后重新请求',
      },
    },
  }
}

function parseModelJson(content: string) {
  try {
    return JSON.parse(content.trim()) as Record<string, unknown>
  } catch {
    const match = content.match(/\{[\s\S]*\}/)
    if (!match) return null
    try {
      return JSON.parse(match[0]) as Record<string, unknown>
    } catch {
      return null
    }
  }
}

function numberOrNull(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringArray(value: unknown, fallback: string[]) {
  if (!Array.isArray(value)) return fallback
  const items = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
  return items.length ? items.slice(0, 5) : fallback
}

function parseBookLevels(value: unknown, direction: 'bid' | 'ask'): OrderBookLevel[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => {
      const record = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
      const price = Number(record.price)
      const size = Number(record.size)
      return Number.isFinite(price) && Number.isFinite(size) ? { price, size } : null
    })
    .filter((item): item is OrderBookLevel => item !== null)
    .sort((left, right) => direction === 'bid' ? right.price - left.price : left.price - right.price)
    .slice(0, 3)
}

async function fetchOrderBook(assetId: string): Promise<OrderBookContext> {
  try {
    const response = await fetch(`https://clob.polymarket.com/book?token_id=${encodeURIComponent(assetId)}`, { cache: 'no-store' })
    if (!response.ok) throw new Error(`CLOB returned ${response.status}`)
    const payload = await response.json() as Record<string, unknown>
    const bids = parseBookLevels(payload.bids, 'bid')
    const asks = parseBookLevels(payload.asks, 'ask')
    return {
      assetId,
      timestamp: typeof payload.timestamp === 'string' ? payload.timestamp : null,
      bestBid: bids[0]?.price ?? null,
      bestAsk: asks[0]?.price ?? null,
      bids,
      asks,
      minOrderSize: numberOrNull(Number(payload.min_order_size)),
      tickSize: numberOrNull(Number(payload.tick_size)),
      lastTradePrice: numberOrNull(Number(payload.last_trade_price)),
    }
  } catch (error) {
    return {
      assetId,
      timestamp: null,
      bestBid: null,
      bestAsk: null,
      bids: [],
      asks: [],
      minOrderSize: null,
      tickSize: null,
      lastTradePrice: null,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function enrichMarketLinesWithOrderBooks(marketLines: MarketLineContext[]) {
  return Promise.all(marketLines.map(async (line) => {
    const [yesOrderBook, noOrderBook] = await Promise.all([
      line.yesAssetId ? fetchOrderBook(line.yesAssetId) : Promise.resolve(null),
      line.noAssetId ? fetchOrderBook(line.noAssetId) : Promise.resolve(null),
    ])
    return { ...line, yesOrderBook, noOrderBook }
  }))
}

function pickTemplateComparison(value: unknown): MetarAnalogyResult['templateComparison'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const stance = record.stance
  if (stance !== 'more_conservative' && stance !== 'similar' && stance !== 'more_aggressive') return null
  return {
    stance,
    reason: typeof record.reason === 'string' ? record.reason : '',
  }
}

function pickTodayMechanism(value: unknown): MetarAnalogyResult['todayMechanism'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const type = record.type
  if (
    type !== 'clear_heating' &&
    type !== 'cloud_limited' &&
    type !== 'precip_limited' &&
    type !== 'wind_shift_limited' &&
    type !== 'humid_limited' &&
    type !== 'uncertain'
  ) return null
  return {
    type,
    evidence: stringArray(record.evidence, []),
  }
}

function pickHistoricalJudgements(value: unknown): NonNullable<MetarAnalogyResult['historicalJudgements']> {
  if (!Array.isArray(value)) return []
  return value.slice(0, 7).map((item): NonNullable<MetarAnalogyResult['historicalJudgements']>[number] => {
    const record = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
    const mechanismMatch = record.mechanismMatch
    const weight = record.weight
    return {
      date: typeof record.date === 'string' ? record.date : '',
      actualDeltaC: numberOrNull(record.actualDeltaC),
      mechanismMatch: mechanismMatch === 'strong' || mechanismMatch === 'partial' || mechanismMatch === 'weak' || mechanismMatch === 'exclude' ? mechanismMatch : 'weak',
      weight: weight === 'high' || weight === 'medium' || weight === 'low' || weight === 'zero' ? weight : 'low',
      evidence: typeof record.evidence === 'string' ? record.evidence : '',
      useInEstimate: typeof record.useInEstimate === 'string' ? record.useInEstimate : '',
    }
  }).filter((item) => item.date || item.evidence || item.useInEstimate)
}

function pickScenario(value: unknown): MetarAnalogyResult['scenario'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  return {
    main: typeof record.main === 'string' ? record.main : '',
    low: typeof record.low === 'string' ? record.low : '',
    high: typeof record.high === 'string' ? record.high : '',
  }
}

function pickTodayContext(value: unknown): MetarAnalogyResult['todayContext'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const localTimeStage = record.localTimeStage
  return {
    stationAndClimate: typeof record.stationAndClimate === 'string' ? record.stationAndClimate : '',
    localTimeStage:
      localTimeStage === 'morning' ||
      localTimeStage === 'noon' ||
      localTimeStage === 'afternoon' ||
      localTimeStage === 'late_afternoon' ||
      localTimeStage === 'evening'
        ? localTimeStage
        : 'unknown',
    heatingWindowAssessment: typeof record.heatingWindowAssessment === 'string' ? record.heatingWindowAssessment : '',
    currentTrendAssessment: typeof record.currentTrendAssessment === 'string' ? record.currentTrendAssessment : '',
    physicalUpsideC: typeof record.physicalUpsideC === 'string' ? record.physicalUpsideC : '',
  }
}

function pickTradeWeatherVerdict(value: unknown): MetarAnalogyResult['tradeWeatherVerdict'] {
  return value === 'support_upside' || value === 'against_upside' || value === 'neutral' || value === 'no_trade' ? value : 'neutral'
}

function pickEdgeQuality(value: unknown): MetarAnalogyResult['edgeQuality'] {
  return value === 'strong' || value === 'medium' || value === 'weak' || value === 'none' ? value : 'weak'
}

function pickT3Assessment(parsed: Record<string, unknown>): NonNullable<MetarAnalogyResult['t3Assessment']> | null {
  const weatherRecord = typeof parsed.weatherAssessment === 'object' && parsed.weatherAssessment !== null && !Array.isArray(parsed.weatherAssessment)
    ? parsed.weatherAssessment as Record<string, unknown>
    : null
  const decisionRecord = typeof parsed.decision === 'object' && parsed.decision !== null && !Array.isArray(parsed.decision)
    ? parsed.decision as Record<string, unknown>
    : null
  if (!weatherRecord || !decisionRecord) return null
  const range = Array.isArray(weatherRecord.remainingWarmingRangeC) ? weatherRecord.remainingWarmingRangeC : []
  const action = decisionRecord.action
  const confidence = decisionRecord.confidence
  const opportunityRecord = typeof parsed.opportunity === 'object' && parsed.opportunity !== null && !Array.isArray(parsed.opportunity)
    ? parsed.opportunity as Record<string, unknown>
    : null
  const side = opportunityRecord?.side
  return {
    weatherAssessment: {
      summary: typeof weatherRecord.summary === 'string' ? weatherRecord.summary : '',
      remainingWarmingRangeC: [numberOrNull(range[0]), numberOrNull(range[1])],
      likelyBuckets: stringArray(weatherRecord.likelyBuckets, []),
      keyEvidence: stringArray(weatherRecord.keyEvidence, []),
      mainUncertainties: stringArray(weatherRecord.mainUncertainties, []),
    },
    opportunity: opportunityRecord && (side === 'YES' || side === 'NO')
      ? {
        bucket: typeof opportunityRecord.bucket === 'string' ? opportunityRecord.bucket : '',
        side,
        executablePrice: numberOrNull(opportunityRecord.executablePrice),
        reason: typeof opportunityRecord.reason === 'string' ? opportunityRecord.reason : '',
      }
      : null,
    decision: {
      action: action === 'TRADE' || action === 'WATCH' || action === 'NO_TRADE' ? action : 'NO_TRADE',
      confidence: confidence === 'high' || confidence === 'medium' || confidence === 'low' ? confidence : 'low',
      reason: typeof decisionRecord.reason === 'string' ? decisionRecord.reason : '',
      recheckWhen: typeof decisionRecord.recheckWhen === 'string' ? decisionRecord.recheckWhen : '',
    },
  }
}

function pickKeyLineAssessment(value: unknown): NonNullable<MetarAnalogyResult['keyLineAssessment']> {
  if (!Array.isArray(value)) return []
  return value.slice(0, 6).map((item): NonNullable<MetarAnalogyResult['keyLineAssessment']>[number] => {
    const record = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
    const weatherDifficulty = record.weatherDifficulty
    return {
      line: typeof record.line === 'string' ? record.line : '',
      neededRiseC: numberOrNull(record.neededRiseC),
      weatherDifficulty: weatherDifficulty === 'easy' || weatherDifficulty === 'borderline' || weatherDifficulty === 'hard' || weatherDifficulty === 'unknown' ? weatherDifficulty : 'unknown',
      comment: typeof record.comment === 'string' ? record.comment : '',
    }
  }).filter((item) => item.line || item.comment)
}

function pickSemanticAdjustments(value: unknown): NonNullable<MetarAnalogyResult['semanticAdjustments']> {
  if (!Array.isArray(value)) return []
  return value.slice(0, 6).map((item): NonNullable<MetarAnalogyResult['semanticAdjustments']>[number] => {
    const record = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
    const action = record.action
    return {
      date: typeof record.date === 'string' ? record.date : '',
      action: action === 'support' || action === 'downweight' || action === 'exclude' ? action : 'support',
      metarEvidence: typeof record.metarEvidence === 'string' ? record.metarEvidence : '',
      effect: typeof record.effect === 'string' ? record.effect : '',
    }
  }).filter((item) => item.date || item.metarEvidence || item.effect)
}

function buildPromptPayload(
  city: City,
  current: DayCandidate,
  candidates: DayCandidate[],
  templateVersion: MetarAnalogyTemplateVersion,
  rawMetarByDay: ReturnType<typeof buildRawMetarByDay>,
  todayRows: NormalizedMetarRow[],
  referenceMinute: number,
  marketLines: MarketLineContext[],
  nwpModels: NwpModelContext[],
  tafRows: TafContext[],
) {
  const isTemplate2 = templateVersion === 'template-2'
  const isTemplate3 = templateVersion === 'template-3'
  const todayMetarSeries = todayRows
    .filter((row) => row.localMinute >= DAY_START_MINUTE && row.localMinute <= referenceMinute)
    .map((row) => ({
      observed_at_local: row.observed_at_local,
      temp_c: row.temp_c,
      dewpoint_c: row.dewpoint_c,
      spread_c: row.spread_c,
      wind_dir_deg: row.wind_dir_deg,
      wind_speed_mps: row.wind_speed_mps,
      visibility: row.visibility,
      altimeter_hpa: row.altimeter_hpa,
      weather: row.weather,
      clouds: row.clouds,
      raw_text: row.raw_text,
    }))
  if (isTemplate3) {
    const toDisplayUnit = (value: number | null | undefined) => value == null ? null : Number((value * 100).toFixed(2))
    const marketSnapshot = {
      title: marketLines.find((line) => line.eventTitle)?.eventTitle ?? `${city.nameEn} daily highest temperature`,
      rows: marketLines.map((line) => ({
        temperature_bucket: line.label,
        displayed_probability_pct: toDisplayUnit(line.yesPrice),
        buy_yes_cents: toDisplayUnit(line.yesOrderBook?.bestAsk ?? line.yesBestAsk),
        buy_no_cents: toDisplayUnit(line.noOrderBook?.bestAsk),
        volume_usd: line.volume ?? null,
      })),
    }
    return {
      template: {
        key: LLM_TEMPLATE_KEY,
        version: templateVersion,
        variant: 'station-weather-market-decision',
        intent: '结合具体机场、METAR、TAF、NWP 与当前页面盘口寻找错价',
      },
      output_schema: {
        weatherAssessment: {
          summary: 'string',
          remainingWarmingRangeC: '[number|null, number|null]',
          likelyBuckets: 'string[]',
          keyEvidence: 'string[]',
          mainUncertainties: 'string[]',
        },
        opportunity: 'null 或对象：bucket, side=YES|NO, executablePrice=number|null, reason',
        decision: '对象：action=TRADE|WATCH|NO_TRADE, confidence=high|medium|low, reason, recheckWhen',
      },
      city: {
        name: city.nameCn || city.nameEn,
        airportCode: city.airportCode,
        timezone: city.timezone,
        country: city.country,
        latitude: city.latitude,
        longitude: city.longitude,
      },
      current_day: current,
      today_metar_series: todayMetarSeries,
      taf_reports: tafRows,
      nwp_models: nwpModels,
      market_snapshot: marketSnapshot,
    }
  }
  return {
    template: {
      key: LLM_TEMPLATE_KEY,
      version: templateVersion,
      variant: isTemplate2 ? '05-19-full-raw-metar' : '05-19-summary-only',
      intent: isTemplate2 ? '服务端数值摘要 + 最近7天完整 METAR 原文语义复核' : '服务端数值摘要类比',
    },
    output_schema: {
      summary: 'string，80字以内，直接给出还可能升温多少和可靠性',
      estimateDeltaC: 'number|null，当前时刻之后还会升温的中值估计',
      estimateRangeLowC: 'number|null',
      estimateRangeHighC: 'number|null',
      confidence: '高|中|低',
      similarDays: '最多3个对象：date, similarity, actualDeltaC, reason',
      excludedDays: '最多4个对象：date, reason',
      risks: '2-4条字符串',
      todayContext: isTemplate2 ? '对象：stationAndClimate, localTimeStage=morning|noon|afternoon|late_afternoon|evening|unknown, heatingWindowAssessment, currentTrendAssessment, physicalUpsideC；先判断地点、时间窗口、今日自身走势和物理上行空间' : 'null',
      tradeWeatherVerdict: isTemplate2 ? 'support_upside|against_upside|neutral|no_trade；只代表天气证据，不是交易指令' : 'neutral',
      edgeQuality: isTemplate2 ? 'strong|medium|weak|none；天气证据质量，不等于下注建议' : 'weak',
      keyLineAssessment: isTemplate2 ? '数组，每项 line, neededRiseC(number|null), weatherDifficulty=easy|borderline|hard|unknown, comment；对输入盘口线逐条评估天气难度，无法从标签换算则 neededRiseC=null' : '空数组',
      noTradeReasons: isTemplate2 ? '数组；天气证据不足或不适合交易的原因' : '空数组',
      evidenceFor: isTemplate2 ? '数组；支持继续升温的天气证据' : '空数组',
      evidenceAgainst: isTemplate2 ? '数组；反对继续升温的天气证据' : '空数组',
      watchItems: isTemplate2 ? '数组；下一条 METAR 或后续盘口应重点观察什么' : '空数组',
      todayMechanism: isTemplate2 ? '对象：type=clear_heating|cloud_limited|precip_limited|wind_shift_limited|humid_limited|uncertain，evidence=字符串数组；识别今天当前升温机制' : 'null',
      historicalJudgements: isTemplate2 ? '数组，每项 date, actualDeltaC, mechanismMatch=strong|partial|weak|exclude, weight=high|medium|low|zero, evidence, useInEstimate；逐日判断历史样本是否同机制' : '空数组',
      scenario: isTemplate2 ? '对象：main, low, high；说明主情景、低情景、高情景' : 'null',
      rawMetarFindings: isTemplate2 ? '2-5条字符串，完整 METAR 原文中对机制判断有影响的发现；template-1 可为空数组' : '空数组',
      templateComparison: isTemplate2 ? '对象：stance=more_conservative|similar|more_aggressive，reason=相对模板1/服务端摘要判断的变化原因' : 'null',
      semanticAdjustments: isTemplate2 ? '数组，每项 date, action=support|downweight|exclude, metarEvidence, effect；说明原文如何支持/降权/剔除某日' : '空数组',
      methodNote: 'string，说明这是近7天同站METAR条件类比，不是简单平均，也不是绝对最高温预报',
    },
    city: {
      name: city.nameCn || city.nameEn,
      airportCode: city.airportCode,
      timezone: city.timezone,
      country: city.country,
      latitude: city.latitude,
      longitude: city.longitude,
    },
    current_day: current,
    today_metar_series: todayMetarSeries,
    server_computed_historical_days: candidates,
    ...(isTemplate2 ? { raw_metar_by_day: rawMetarByDay, market_lines: marketLines, nwp_models: nwpModels } : {}),
  }
}

function buildMessages(payload: ReturnType<typeof buildPromptPayload>) {
  if (payload.template.version === 'template-3') {
    return [
      {
        role: 'system' as const,
        content: [
          '你是一名机场最高温预测市场分析员。',
          '系统会提供具体机场信息、当天连续 METAR、最新 TAF、NWP 逐小时预报和当前页面盘口。',
          '请结合该机场自身的地理位置、季节、当地时间和天气特征，判断实际温度走势是否正在偏离预报路径，以及盘口是否尚未充分反映这种变化。',
          '你的目标是寻找具有足够依据的可交易错价，而不是强行预测最终温度。特别是当结果取决于小数取整、短时云隙或微小扰动时，应明确承认不确定性。',
          '最终选择 TRADE、WATCH 或 NO_TRADE。没有交易机会是完全正常的结论，不需要勉强选择标的。',
          'market_snapshot 中 displayed_probability_pct 是页面概率，buy_yes_cents 和 buy_no_cents 是页面当前买价；价格缺失时不要自行推算。',
          '请返回与 output_schema 一致的合法 JSON object，不要 Markdown，不要输出 JSON 之外的文字。',
        ].join('\n'),
      },
      {
        role: 'user' as const,
        content: JSON.stringify(payload),
      },
    ]
  }
  return [
    {
      role: 'system' as const,
      content: [
        '你是中文机场天气短临类比分析助手。',
        'template-1 只提供服务端预处理摘要；template-2 会同时提供服务端预处理摘要和最近7天完整 METAR 原文。',
        'template-2 的定位是交易前天气证据审查器：只判断天气事实是否支持继续升温、证据强弱和关键盘口线天气难度，不给买入/卖出/下注指令。',
        '用户要的不是绝对最高温预报，而是基于当前站点、当前本地时间、今日走势、NWP 曲线、同一机场近7天 METAR，判断从当前状态到下午还可能升温多少摄氏度。',
        '服务端已按本地日期、05:00-19:00、当前同一上午时刻做了预处理；server_computed_historical_days[].actualRemainingDeltaC 表示历史日从同一时刻到下午最高 METAR 温度还涨了多少。',
        '你必须优先使用服务端计算出的 actualRemainingDeltaC、referenceTime、afternoonPeakTempC 等数值，避免自己重新手算最高温和增量。',
        '判断优先级是：今天自身事实 > 站点/气候背景与当前时间窗口 > 当前 METAR 物理约束 > NWP 曲线旁证 > 过去7天类比校准。历史样本只能校准，不是主引擎。',
        '如果提供 market_lines，要逐条判断盘口线需要的剩余升温在当前天气条件下是 easy、borderline、hard 还是 unknown；这仍然只是天气难度，不是交易建议。',
        '如果证据不足、时间窗口已晚、今日走势平台/回落、云雨/海风/湿度压制明显，tradeWeatherVerdict 应倾向 no_trade 或 against_upside，edgeQuality 应为 weak/none。',
        '你的核心任务不是统计平均，而是同站 METAR 条件类比研判。actualRemainingDeltaC 只能作为历史结果样本，不能直接简单平均后当作答案。',
        '推理顺序必须是：1) 读取 current_day 识别今天当前升温机制；2) 逐日读取 server_computed_historical_days 和 raw_metar_by_day，判断每个历史日是否与今天同机制；3) 对历史日标记 strong/partial/weak/exclude 和 high/medium/low/zero 权重；4) 在主情景、低情景、高情景之间选择 estimateDeltaC 和区间。',
        '今天机制 type 只能选 clear_heating、cloud_limited、precip_limited、wind_shift_limited、humid_limited、uncertain。机制依据必须来自 METAR 字段或原文，例如温度、露点差、风、云量、能见度、天气现象、TEMPO/BECMG/NOSIG。',
        'estimateDeltaC 应代表“最可信的条件情景中枢”，不是均值；estimateRangeLowC/estimateRangeHighC 应代表仍合理的低/高情景边界。若历史样本分裂，必须在 scenario 或 risks 说明分裂原因。',
        '如果输入包含 raw_metar_by_day，请阅读完整 METAR 原文，对服务端相似度进行语义复核，重点寻找摘要可能遗漏的 METAR 信号：CAVOK/NSC/FEW/SCT/BKN/OVC、CB/TCU、VCSH/SHRA/TSRA、BR/HZ/FG、BECMG/TEMPO/NOSIG、风向摆动、阵风、能见度变化、云量快速发展。',
        '如果完整 METAR 原文显示某个历史日虽然数值相似但天气型不同，请降权或剔除，并在 reason/risk 中说明依据；如果没有 raw_metar_by_day，就只基于服务端摘要判断。',
        'template-2 必须额外输出 todayMechanism、historicalJudgements、scenario，并可输出 rawMetarFindings、templateComparison、semanticAdjustments；template-1 这些字段可以为空数组或 null。',
        '输出仍然只估计“当前时刻之后还可能升温多少”，不要预测绝对最高温。',
        '只能返回合法 JSON object，不要 Markdown，不要输出 JSON 之外的文字。',
      ].join('\n'),
    },
    {
      role: 'user' as const,
      content: JSON.stringify(payload),
    },
  ]
}

function saveLlmInteractionSafely(input: Parameters<typeof llmInteractionRepository.save>[0]) {
  try {
    return llmInteractionRepository.save(input)
  } catch (error) {
    console.warn('[weather-analysis][metar-analogy] failed to persist llm interaction', error instanceof Error ? error.message : String(error))
    return null
  }
}

function updateLlmInteractionParsedJsonSafely(id: number | null | undefined, parsedJson: string, note: string) {
  if (!id) return
  try {
    llmInteractionRepository.updateParsedJson(id, parsedJson, note)
  } catch (error) {
    console.warn('[weather-analysis][metar-analogy] failed to update llm interaction parsed json', error instanceof Error ? error.message : String(error))
  }
}

async function callModel(
  city: City,
  current: DayCandidate,
  candidates: DayCandidate[],
  templateVersion: MetarAnalogyTemplateVersion,
  rawMetarByDay: ReturnType<typeof buildRawMetarByDay>,
  todayRows: NormalizedMetarRow[],
  referenceMinute: number,
  marketLines: MarketLineContext[],
  nwpModels: NwpModelContext[],
  tafRows: TafContext[],
) {
  const traceId = randomUUID()
  const promptPayload = buildPromptPayload(city, current, candidates, templateVersion, rawMetarByDay, todayRows, referenceMinute, marketLines, nwpModels, tafRows)
  const messages = buildMessages(promptPayload)
  const maxTokens = templateVersion === 'template-3' ? 1200 : 1400
  const requestJson = JSON.stringify({
    model: agentConfig.llm.DEEPSEEK_OFFICIAL?.model ?? null,
    temperature: 0,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' },
    prompt_payload: promptPayload,
  })
  const messagesJson = JSON.stringify(messages)
  const baseLog = {
    traceId,
    featureKey: LLM_FEATURE_KEY,
    templateKey: LLM_TEMPLATE_KEY,
    templateVersion,
    templateVariant: templateVersion === 'template-3' ? 'station-weather-market-decision' : templateVersion === 'template-2' ? '05-19-full-raw-metar' : '05-19-summary-only',
    runGroup: traceId,
    provider: 'DEEPSEEK_OFFICIAL',
    cityId: city.id,
    cityName: city.nameCn || city.nameEn,
    stationIcao: city.airportCode,
    requestJson,
    messagesJson,
    metadataJson: JSON.stringify({
      localDate: current.date,
      referenceTime: current.referenceTime,
      candidateCount: candidates.length,
      rawMetarDayCount: templateVersion === 'template-3' ? 0 : Object.keys(rawMetarByDay).length,
      rawMetarRowCount: templateVersion === 'template-3' ? todayRows.length : Object.values(rawMetarByDay).reduce((sum, rows) => sum + rows.length, 0),
      marketLineCount: marketLines.length,
      tafReportCount: tafRows.length,
      dayStart: '05:00',
      dayEnd: '19:00',
    }),
  }
  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  if (!provider?.apiKey || !provider?.model) {
    saveLlmInteractionSafely({
      ...baseLog,
      modelName: provider?.model ?? null,
      status: 'skipped',
      error: 'DEEPSEEK_OFFICIAL is not configured.',
    })
    throw new Error('DEEPSEEK_OFFICIAL is not configured.')
  }
  const client = new OpenAI({ apiKey: provider.apiKey, baseURL: provider.baseURL })
  const startedAt = Date.now()
  try {
    const response = await client.chat.completions.create({
      model: provider.model,
      temperature: 0,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
      messages,
    })
    const responseText = response.choices[0]?.message?.content ?? ''
    const parsed = parseModelJson(responseText)
    const logId = saveLlmInteractionSafely({
      ...baseLog,
      modelName: response.model || provider.model,
      responseText,
      parsedJson: parsed ? JSON.stringify(parsed) : null,
      status: parsed ? 'success' : 'error',
      error: parsed ? null : 'DeepSeek returned non-JSON content.',
      durationMs: Date.now() - startedAt,
      promptTokens: response.usage?.prompt_tokens ?? null,
      completionTokens: response.usage?.completion_tokens ?? null,
      totalTokens: response.usage?.total_tokens ?? null,
    })
    return {
      logId,
      modelName: response.model || provider.model,
      parsed,
    }
  } catch (error) {
    saveLlmInteractionSafely({
      ...baseLog,
      modelName: provider.model,
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt,
    })
    throw error
  }
}

export async function runMetarAnalogyAnalysis(
  city: City,
  options: {
    templateVersion?: MetarAnalogyTemplateVersion
    marketLines?: MarketLineContext[]
    nwpModels?: NwpModelContext[]
    tafRows?: TafContext[]
  } = {},
): Promise<MetarAnalogyResult> {
  const templateVersion: MetarAnalogyTemplateVersion =
    options.templateVersion === 'template-1' || options.templateVersion === 'template-3'
      ? options.templateVersion
      : 'template-2'
  if (!city.airportCode) throw new Error('City airportCode is missing.')
  const rows = await fetchMetarHistory(city.airportCode, city.timezone)
  if (!rows.length) throw new Error('METAR history is missing.')

  const groups = groupByDate(rows)
  const today = getLocalParts(new Date(), city.timezone).date
  const todayRows = groups.get(today) ?? []
  const todayDaytimeRows = todayRows.filter((row) => row.localMinute >= DAY_START_MINUTE && row.localMinute <= DAY_END_MINUTE)
  const latestToday = todayDaytimeRows.filter((row) => row.temp_c !== null).at(-1)
  if (!latestToday) throw new Error('Today METAR rows are missing.')

  const current = buildDayCandidate(today, todayRows, latestToday.localMinute, null)
  const candidates = Array.from(groups.entries())
    .filter(([date]) => date !== today)
    .map(([date, dayRows]) => buildDayCandidate(date, dayRows, latestToday.localMinute, current))
    .sort((left, right) => (right.similarityScore ?? -1) - (left.similarityScore ?? -1))
  const rawMetarByDay = buildRawMetarByDay(groups)
  const marketLines = templateVersion === 'template-3'
    ? await enrichMarketLinesWithOrderBooks(options.marketLines ?? [])
    : options.marketLines ?? []

  let modelName = agentConfig.llm.DEEPSEEK_OFFICIAL?.model ?? 'deterministic'
  const fallback = () => buildFallbackResult(city, rows, current, candidates, modelName, marketLines, options.nwpModels ?? [])

  try {
    const result = await callModel(city, current, candidates, templateVersion, rawMetarByDay, todayRows, latestToday.localMinute, marketLines, options.nwpModels ?? [], options.tafRows ?? [])
    modelName = result.modelName
    if (!result.parsed) {
      const fallbackResult = fallback()
      updateLlmInteractionParsedJsonSafely(result.logId, JSON.stringify(fallbackResult), 'server_fallback_after_unparseable_model_json')
      return fallbackResult
    }
    const t3Assessment = templateVersion === 'template-3' ? pickT3Assessment(result.parsed) : null
    if (templateVersion === 'template-3' && !t3Assessment) {
      const unavailable = buildT3UnavailableResult(fallback(), 'DeepSeek 未返回符合 T3 Schema 的天气与盘口判断，本次不形成交易意见。')
      updateLlmInteractionParsedJsonSafely(result.logId, JSON.stringify(unavailable), 'server_t3_schema_fallback')
      return unavailable
    }
    if (templateVersion === 'template-3' && t3Assessment) {
      const [rangeLow, rangeHigh] = t3Assessment.weatherAssessment.remainingWarmingRangeC
      const estimateDeltaC = rangeLow !== null && rangeHigh !== null ? Number(((rangeLow + rangeHigh) / 2).toFixed(1)) : rangeLow ?? rangeHigh
      return {
        ...fallback(),
        summary: t3Assessment.weatherAssessment.summary || t3Assessment.decision.reason || 'T3 已完成天气与盘口综合判断。',
        estimateDeltaC,
        estimateRangeLowC: rangeLow,
        estimateRangeHighC: rangeHigh,
        confidence: t3Assessment.decision.confidence === 'high' ? '高' : t3Assessment.decision.confidence === 'medium' ? '中' : '低',
        risks: t3Assessment.weatherAssessment.mainUncertainties,
        noTradeReasons: t3Assessment.decision.action === 'NO_TRADE' ? [t3Assessment.decision.reason].filter(Boolean) : [],
        evidenceFor: t3Assessment.weatherAssessment.keyEvidence,
        watchItems: t3Assessment.decision.recheckWhen ? [t3Assessment.decision.recheckWhen] : [],
        methodNote: 'T3 使用具体机场、当天 METAR、TAF、NWP 逐小时路径和 Polymarket 页面 YES/NO 买价，由 DeepSeek 综合判断 TRADE、WATCH 或 NO_TRADE。',
        analyzedAt: new Date().toISOString(),
        modelName,
        source: 'llm',
        t3Assessment,
      }
    }
    return {
      summary: typeof result.parsed.summary === 'string' && result.parsed.summary.trim() ? result.parsed.summary.trim() : fallback().summary,
      estimateDeltaC: numberOrNull(result.parsed.estimateDeltaC),
      estimateRangeLowC: numberOrNull(result.parsed.estimateRangeLowC),
      estimateRangeHighC: numberOrNull(result.parsed.estimateRangeHighC),
      confidence: result.parsed.confidence === '高' || result.parsed.confidence === '中' || result.parsed.confidence === '低' ? result.parsed.confidence : fallback().confidence,
      similarDays: Array.isArray(result.parsed.similarDays)
        ? result.parsed.similarDays.slice(0, 3).map((item) => {
          const record = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
          return {
            date: typeof record.date === 'string' ? record.date : '',
            similarity: typeof record.similarity === 'string' ? record.similarity : '',
            actualDeltaC: numberOrNull(record.actualDeltaC),
            reason: typeof record.reason === 'string' ? record.reason : '',
          }
        }).filter((item) => item.date)
        : fallback().similarDays,
      excludedDays: Array.isArray(result.parsed.excludedDays)
        ? result.parsed.excludedDays.slice(0, 4).map((item) => {
          const record = typeof item === 'object' && item !== null ? item as Record<string, unknown> : {}
          return {
            date: typeof record.date === 'string' ? record.date : '',
            reason: typeof record.reason === 'string' ? record.reason : '',
          }
        }).filter((item) => item.date)
        : fallback().excludedDays,
      risks: stringArray(result.parsed.risks, fallback().risks),
      rawMetarFindings: stringArray(result.parsed.rawMetarFindings, []),
      todayContext: pickTodayContext(result.parsed.todayContext),
      tradeWeatherVerdict: pickTradeWeatherVerdict(result.parsed.tradeWeatherVerdict),
      edgeQuality: pickEdgeQuality(result.parsed.edgeQuality),
      keyLineAssessment: pickKeyLineAssessment(result.parsed.keyLineAssessment),
      noTradeReasons: stringArray(result.parsed.noTradeReasons, []),
      evidenceFor: stringArray(result.parsed.evidenceFor, []),
      evidenceAgainst: stringArray(result.parsed.evidenceAgainst, []),
      watchItems: stringArray(result.parsed.watchItems, []),
      todayMechanism: pickTodayMechanism(result.parsed.todayMechanism),
      historicalJudgements: pickHistoricalJudgements(result.parsed.historicalJudgements),
      scenario: pickScenario(result.parsed.scenario),
      templateComparison: pickTemplateComparison(result.parsed.templateComparison),
      semanticAdjustments: pickSemanticAdjustments(result.parsed.semanticAdjustments),
      t3Assessment: null,
      methodNote: typeof result.parsed.methodNote === 'string' && result.parsed.methodNote.trim() ? result.parsed.methodNote.trim() : fallback().methodNote,
      analyzedAt: new Date().toISOString(),
      modelName,
      source: 'llm',
      rowCount: rows.length,
      candidateCount: candidates.length,
      current: {
        localDate: current.date,
        referenceTime: current.referenceTime,
        tempC: Number.isFinite(current.referenceTempC) ? current.referenceTempC : null,
        dewpointC: current.latestDewpointC,
        spreadC: current.latestSpreadC,
      },
    }
  } catch (error) {
    console.warn('[weather-analysis][metar-analogy] using deterministic fallback', error instanceof Error ? error.message : String(error))
    const fallbackResult = fallback()
    return templateVersion === 'template-3'
      ? buildT3UnavailableResult(fallbackResult, `T3 调用失败：${error instanceof Error ? error.message : String(error)}`)
      : fallbackResult
  }
}
