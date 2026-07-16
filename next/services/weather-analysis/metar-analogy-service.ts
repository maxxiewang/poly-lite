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
type MetarAnalogyTemplateVersion = 'template-1' | 'template-2'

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

function buildFallbackResult(
  city: City,
  rows: NormalizedMetarRow[],
  current: DayCandidate,
  candidates: DayCandidate[],
  modelName: string,
): MetarAnalogyResult {
  const usable = candidates
    .filter((day) => !day.excludedReason && day.actualRemainingDeltaC !== null && day.similarityScore !== null)
    .sort((left, right) => (right.similarityScore ?? 0) - (left.similarityScore ?? 0))
    .slice(0, 3)
  const deltas = usable.map((day) => day.actualRemainingDeltaC).filter((value): value is number => value !== null)
  const estimate = deltas.length ? Number((deltas.reduce((sum, value) => sum + value, 0) / deltas.length).toFixed(1)) : null
  return {
    summary: estimate === null ? `${city.nameCn || city.nameEn} 近7天可比样本不足，暂不形成剩余升温估计。` : `按近7天最相似上午类比，当前之后剩余升温中值约 ${estimate.toFixed(1)}℃。`,
    estimateDeltaC: estimate,
    estimateRangeLowC: deltas.length ? Math.min(...deltas) : null,
    estimateRangeHighC: deltas.length ? Math.max(...deltas) : null,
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
    templateComparison: null,
    semanticAdjustments: [],
    methodNote: '服务端先按同一机场近7天 METAR 对齐到当前上午时刻，再比较当前之后到19:00前的实际最高温增量。',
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
) {
  const isTemplate2 = templateVersion === 'template-2'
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
      rawMetarFindings: isTemplate2 ? '2-5条字符串，完整 METAR 原文中对判断有影响的发现；template-1 可为空数组' : '空数组',
      templateComparison: isTemplate2 ? '对象：stance=more_conservative|similar|more_aggressive，reason=相对模板1/服务端摘要判断的变化原因' : 'null',
      semanticAdjustments: isTemplate2 ? '数组，每项 date, action=support|downweight|exclude, metarEvidence, effect；说明原文如何支持/降权/剔除某日' : '空数组',
      methodNote: 'string，说明这是近7天同站METAR类比，不是绝对最高温预报',
    },
    city: {
      name: city.nameCn || city.nameEn,
      airportCode: city.airportCode,
      timezone: city.timezone,
    },
    current_day: current,
    server_computed_historical_days: candidates,
    ...(isTemplate2 ? { raw_metar_by_day: rawMetarByDay } : {}),
  }
}

function buildMessages(payload: ReturnType<typeof buildPromptPayload>) {
  return [
    {
      role: 'system' as const,
      content: [
        '你是中文机场天气短临类比分析助手。',
        'template-1 只提供服务端预处理摘要；template-2 会同时提供服务端预处理摘要和最近7天完整 METAR 原文。',
        '用户要的不是绝对最高温预报，而是基于同一机场近7天 METAR，判断从当前上午状态到下午还可能升温多少摄氏度。',
        '服务端已按本地日期、05:00-19:00、当前同一上午时刻做了预处理；server_computed_historical_days[].actualRemainingDeltaC 表示历史日从同一时刻到下午最高 METAR 温度还涨了多少。',
        '你必须优先使用服务端计算出的 actualRemainingDeltaC、referenceTime、afternoonPeakTempC 等数值，避免自己重新手算最高温和增量。',
        '如果输入包含 raw_metar_by_day，请阅读完整 METAR 原文，对服务端相似度进行语义复核，重点寻找摘要可能遗漏的 METAR 信号：CAVOK/NSC/FEW/SCT/BKN/OVC、CB/TCU、VCSH/SHRA/TSRA、BR/HZ/FG、BECMG/TEMPO/NOSIG、风向摆动、阵风、能见度变化、云量快速发展。',
        '如果完整 METAR 原文显示某个历史日虽然数值相似但天气型不同，请降权或剔除，并在 reason/risk 中说明依据；如果没有 raw_metar_by_day，就只基于服务端摘要判断。',
        'template-2 必须额外输出 rawMetarFindings、templateComparison、semanticAdjustments，用来解释完整 METAR 原文相对服务端摘要带来的增量信息；template-1 这些字段可以为空数组或 null。',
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
) {
  const traceId = randomUUID()
  const promptPayload = buildPromptPayload(city, current, candidates, templateVersion, rawMetarByDay)
  const messages = buildMessages(promptPayload)
  const requestJson = JSON.stringify({
    model: agentConfig.llm.DEEPSEEK_OFFICIAL?.model ?? null,
    temperature: 0,
    max_tokens: 1400,
    response_format: { type: 'json_object' },
    prompt_payload: promptPayload,
  })
  const messagesJson = JSON.stringify(messages)
  const baseLog = {
    traceId,
    featureKey: LLM_FEATURE_KEY,
    templateKey: LLM_TEMPLATE_KEY,
    templateVersion,
    templateVariant: templateVersion === 'template-2' ? '05-19-full-raw-metar' : '05-19-summary-only',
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
      rawMetarDayCount: Object.keys(rawMetarByDay).length,
      rawMetarRowCount: Object.values(rawMetarByDay).reduce((sum, rows) => sum + rows.length, 0),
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
      max_tokens: 1400,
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
  options: { templateVersion?: MetarAnalogyTemplateVersion } = {},
): Promise<MetarAnalogyResult> {
  const templateVersion = options.templateVersion === 'template-1' ? 'template-1' : 'template-2'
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

  let modelName = agentConfig.llm.DEEPSEEK_OFFICIAL?.model ?? 'deterministic'
  const fallback = () => buildFallbackResult(city, rows, current, candidates, modelName)

  try {
    const result = await callModel(city, current, candidates, templateVersion, rawMetarByDay)
    modelName = result.modelName
    if (!result.parsed) {
      const fallbackResult = fallback()
      updateLlmInteractionParsedJsonSafely(result.logId, JSON.stringify(fallbackResult), 'server_fallback_after_unparseable_model_json')
      return fallbackResult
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
      templateComparison: pickTemplateComparison(result.parsed.templateComparison),
      semanticAdjustments: pickSemanticAdjustments(result.parsed.semanticAdjustments),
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
    return fallback()
  }
}
