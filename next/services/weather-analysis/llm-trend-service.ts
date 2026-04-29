import OpenAI from 'openai'
import { z } from 'zod'

import { agentConfig } from '@/agent/config'

function normalizeConfidence(value: unknown) {
  if (typeof value !== 'string') return value
  const normalized = value.trim().toLowerCase()

  if (['high', '高', '较高', '很高', '高置信度'].includes(normalized)) return 'high'
  if (['medium', 'mid', 'moderate', '中', '中等', '一般', '中置信度'].includes(normalized)) return 'medium'
  if (['low', '低', '较低', '很低', '低置信度'].includes(normalized)) return 'low'

  return value
}

const weatherTrendSchema = z.object({
  station_weather_analysis: z.string().min(1),
  nwp_weather_drivers: z.string().min(1),
  warming_sustainability: z.string().min(1),
  likely_high_reasoning: z.string().min(1),
  ecmwf_trend_analysis: z.string().min(1),
  metar_observation_analysis: z.string().min(1),
  model_vs_reality: z.string().min(1),
  likely_high_temp_c: z.object({
    range: z.tuple([z.number(), z.number()]),
    most_likely: z.number(),
  }),
  likely_peak_time: z.string().min(1),
  key_factors: z.array(z.string().min(1)).min(1),
  confidence: z.preprocess(normalizeConfidence, z.enum(['low', 'medium', 'high'])),
  summary: z.string().min(1),
})

export type WeatherTrendAnalysis = z.infer<typeof weatherTrendSchema>

export type WeatherTrendRunResult = {
  analysis: WeatherTrendAnalysis
  analyzedAt: string
  modelName: string
  durationMs: number
  input: Record<string, unknown>
  source: 'llm' | 'fallback' | 'mock'
  fallbackReason?: string
}

type WeatherTrendInput = {
  city: {
    id: number
    nameEn: string
    nameCn: string
    airportCode: string | null
    airportName: string | null
    timezone: string
  }
  localDate: string | null
  localTime: string | null
  metarRows: Array<Record<string, unknown>>
  nwpData: {
    localDate?: string
    models?: Array<{
      modelKey?: string
      modelLabel?: string
      current?: unknown
      daily?: unknown
      hourly?: unknown[]
      nextHours?: unknown[]
      intradayPeak?: unknown
      freshness?: unknown
    }>
  }
}

function extractJson(text: string) {
  const trimmed = text.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed
  const match = trimmed.match(/\{[\s\S]*\}/)
  return match?.[0] ?? trimmed
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeWeatherTrendPayload(payload: unknown) {
  if (!isRecord(payload)) return payload

  if (isRecord(payload.analysis)) return payload.analysis
  if (isRecord(payload.data) && isRecord(payload.data.analysis)) return payload.data.analysis
  if (isRecord(payload.result)) return payload.result

  return payload
}

function parseWeatherTrendResponse(response: string) {
  const jsonText = extractJson(response)
  let json: unknown
  try {
    json = JSON.parse(jsonText) as unknown
  } catch (error) {
    console.error('[weather-analysis][llm-trend] invalid llm json syntax', {
      error: error instanceof Error ? error.message : String(error),
      raw: response.slice(0, 2000),
      extracted: jsonText.slice(0, 2000),
    })
    throw error
  }
  const normalized = normalizeWeatherTrendPayload(json)
  const parsed = weatherTrendSchema.safeParse(normalized)

  if (!parsed.success) {
    console.error('[weather-analysis][llm-trend] invalid llm json', {
      issues: parsed.error.issues,
      raw: response.slice(0, 2000),
      normalized,
    })
    throw new Error(`DeepSeek 返回结构不符合约定：${parsed.error.issues.map((issue) => issue.message).join('; ')}`)
  }

  return parsed.data
}

function toNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

function round(value: number | null, digits = 1) {
  if (value === null) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function getString(value: unknown) {
  return typeof value === 'string' ? value : null
}

function getRecordNumber(row: Record<string, unknown>, key: string) {
  return toNumber(row[key])
}

function getMetarTime(row: Record<string, unknown>) {
  return getString(row.observed_at_local) ?? getString(row.observed_at_utc)
}

function parseMetarRaw(raw: string | null) {
  if (!raw) {
    return {
      wind: null,
      visibility: null,
      weather: [] as string[],
      clouds: [] as string[],
      altimeter: null,
    }
  }

  const tokens = raw.split(/\s+/).filter(Boolean)
  const wind = tokens.find((token) => /^(?:\d{3}|VRB)\d{2,3}(?:G\d{2,3})?(?:KT|MPS)$/.test(token)) ?? null
  const visibility = tokens.find((token) => /^(?:\d{4}|CAVOK)$/.test(token)) ?? null
  const weather = tokens.filter((token) => /^[-+]?((?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS))+$/.test(token))
  const clouds = tokens.filter((token) => /^(FEW|SCT|BKN|OVC|NSC|NCD|SKC|CLR)\d{0,3}/.test(token))
  const altimeter = tokens.find((token) => /^(Q\d{4}|A\d{4})$/.test(token)) ?? null

  return { wind, visibility, weather, clouds, altimeter }
}

function getHourlyRows(model: { hourly?: unknown[]; nextHours?: unknown[] }) {
  const source = Array.isArray(model.hourly) && model.hourly.length ? model.hourly : model.nextHours
  return (Array.isArray(source) ? source : []).filter(isRecord)
}

function findClosestModelPoint(hourly: Array<Record<string, unknown>>, targetTime: string | null) {
  if (!targetTime) return null
  const normalizedTarget = targetTime.includes('T') ? targetTime.slice(0, 16) : targetTime.replace(' ', 'T').slice(0, 16)
  const exact = hourly.find((point) => getString(point.time)?.slice(0, 16) === normalizedTarget)
  if (exact) return exact

  const targetDate = new Date(normalizedTarget).getTime()
  if (!Number.isFinite(targetDate)) return null
  return hourly.reduce<Record<string, unknown> | null>((best, point) => {
    const time = getString(point.time)
    if (!time) return best
    const diff = Math.abs(new Date(time).getTime() - targetDate)
    if (!Number.isFinite(diff)) return best
    if (!best) return point
    const bestTime = getString(best.time)
    const bestDiff = bestTime ? Math.abs(new Date(bestTime).getTime() - targetDate) : Number.POSITIVE_INFINITY
    return diff < bestDiff ? point : best
  }, null)
}

function getPeakPoint(hourly: Array<Record<string, unknown>>) {
  return hourly.reduce<Record<string, unknown> | null>((best, point) => {
    const temp = getRecordNumber(point, 'temperature_2m')
    if (temp === null) return best
    const bestTemp = best ? getRecordNumber(best, 'temperature_2m') : null
    return bestTemp === null || temp > bestTemp ? point : best
  }, null)
}

function compactForecastPoint(point: Record<string, unknown>) {
  return {
    time: getString(point.time),
    temperature_2m: getRecordNumber(point, 'temperature_2m'),
    relative_humidity_2m: getRecordNumber(point, 'relative_humidity_2m'),
    dew_point_2m: getRecordNumber(point, 'dew_point_2m'),
    precipitation: getRecordNumber(point, 'precipitation'),
    rain: getRecordNumber(point, 'rain'),
    showers: getRecordNumber(point, 'showers'),
    cloud_cover: getRecordNumber(point, 'cloud_cover'),
    wind_speed_10m: getRecordNumber(point, 'wind_speed_10m'),
    wind_direction_10m: getRecordNumber(point, 'wind_direction_10m'),
    wind_gusts_10m: getRecordNumber(point, 'wind_gusts_10m'),
    pressure_msl: getRecordNumber(point, 'pressure_msl'),
  }
}

function buildAnalysisInput(input: WeatherTrendInput) {
  const ecmwf = compactEcmwfModel(input)
  if (!ecmwf) return null

  const hourly = getHourlyRows(ecmwf)
  const latestMetar = input.metarRows.find(isRecord) ?? null
  const latestMetarTime = latestMetar ? getMetarTime(latestMetar) : null
  const latestMetarTemp = latestMetar ? getRecordNumber(latestMetar, 'temp_c') : null
  const latestMetarDewpoint = latestMetar ? getRecordNumber(latestMetar, 'dewpoint_c') : null
  const latestMetarSpread = latestMetar ? getRecordNumber(latestMetar, 'spread_c') : null
  const closestModelPoint = findClosestModelPoint(hourly, latestMetarTime)
  const modelTempAtLatestMetar = closestModelPoint ? getRecordNumber(closestModelPoint, 'temperature_2m') : null
  const currentBias = latestMetarTemp !== null && modelTempAtLatestMetar !== null ? round(latestMetarTemp - modelTempAtLatestMetar, 2) : null
  const peakPoint = getPeakPoint(hourly)
  const modelPeakTemp = peakPoint ? getRecordNumber(peakPoint, 'temperature_2m') : null
  const modelPeakTime = peakPoint ? getString(peakPoint.time) : null
  const recentMetars = input.metarRows.slice(0, 12).filter(isRecord)
  const chronologicalMetars = [...recentMetars].reverse()
  const firstTemp = chronologicalMetars.length ? getRecordNumber(chronologicalMetars[0], 'temp_c') : null
  const lastTemp = chronologicalMetars.length ? getRecordNumber(chronologicalMetars[chronologicalMetars.length - 1], 'temp_c') : null
  const tempTrendTotal = firstTemp !== null && lastTemp !== null ? round(lastTemp - firstTemp, 2) : null
  const futureFromLatest = hourly.filter((point) => {
    const time = getString(point.time)
    if (!time || !latestMetarTime) return true
    return time.slice(0, 16) >= latestMetarTime.replace(' ', 'T').slice(0, 16)
  })
  const futureClouds = futureFromLatest.map((point) => getRecordNumber(point, 'cloud_cover')).filter((value): value is number => value !== null)
  const futurePrecip = futureFromLatest
    .map((point) => (getRecordNumber(point, 'precipitation') ?? 0) + (getRecordNumber(point, 'rain') ?? 0) + (getRecordNumber(point, 'showers') ?? 0))
    .filter((value) => Number.isFinite(value))
  const maxFutureCloudCover = futureClouds.length ? round(Math.max(...futureClouds), 0) : null
  const maxFuturePrecipMm = futurePrecip.length ? round(Math.max(...futurePrecip), 2) : null
  const avgFutureCloudCover = futureClouds.length ? round(futureClouds.reduce((sum, item) => sum + item, 0) / futureClouds.length, 0) : null
  const futureWindSpeeds = futureFromLatest.map((point) => getRecordNumber(point, 'wind_speed_10m')).filter((value): value is number => value !== null)
  const maxFutureWindSpeed = futureWindSpeeds.length ? round(Math.max(...futureWindSpeeds), 1) : null

  const biasWeight = currentBias === null ? 0 : Math.min(0.65, Math.max(0.25, recentMetars.length / 16))
  const biasAdjustment = currentBias === null ? 0 : currentBias * biasWeight
  const cloudAdjustment = maxFutureCloudCover !== null && maxFutureCloudCover >= 80 ? -0.6 : maxFutureCloudCover !== null && maxFutureCloudCover >= 60 ? -0.3 : 0
  const precipAdjustment = maxFuturePrecipMm !== null && maxFuturePrecipMm > 0.2 ? -0.5 : 0
  const dryAirAdjustment = latestMetarSpread !== null && latestMetarSpread >= 8 && maxFutureCloudCover !== null && maxFutureCloudCover <= 50 ? 0.2 : 0
  const adjustedPeak =
    modelPeakTemp === null
      ? null
      : round(modelPeakTemp + biasAdjustment + cloudAdjustment + precipAdjustment + dryAirAdjustment, 1)
  const uncertainty =
    recentMetars.length >= 5 && currentBias !== null && Math.abs(currentBias) <= 0.5 && maxFuturePrecipMm !== null && maxFuturePrecipMm <= 0.2
      ? 0.6
      : 1

  const metarInterpretationInputs = {
    latest: latestMetar
      ? {
          observed_at_local: getString(latestMetar.observed_at_local),
          temp_c: latestMetarTemp,
          dewpoint_c: latestMetarDewpoint,
          spread_c: latestMetarSpread,
          raw_text: getString(latestMetar.raw_text),
          parsed: parseMetarRaw(getString(latestMetar.raw_text)),
        }
      : null,
    recent: recentMetars.map((row) => ({
      observed_at_local: getString(row.observed_at_local),
      temp_c: getRecordNumber(row, 'temp_c'),
      dewpoint_c: getRecordNumber(row, 'dewpoint_c'),
      spread_c: getRecordNumber(row, 'spread_c'),
      raw_text: getString(row.raw_text),
      parsed: parseMetarRaw(getString(row.raw_text)),
    })),
    temp_trend_total_c: tempTrendTotal,
  }

  const nwpForecastInputs = {
    modelKey: ecmwf.modelKey,
    modelLabel: ecmwf.modelLabel,
    current: isRecord(ecmwf.current) ? compactForecastPoint(ecmwf.current) : ecmwf.current,
    daily: ecmwf.daily,
    intradayPeak: ecmwf.intradayPeak,
    freshness: ecmwf.freshness,
    model_peak_c: modelPeakTemp,
    model_peak_time: modelPeakTime,
    hourly_weather_curve: hourly.map(compactForecastPoint),
    future_weather_drivers: {
      max_cloud_cover_pct: maxFutureCloudCover,
      avg_cloud_cover_pct: avgFutureCloudCover,
      max_precip_mm: maxFuturePrecipMm,
      max_wind_speed_10m: maxFutureWindSpeed,
    },
  }

  const comparisonInputs = {
    model_point_near_latest_metar: closestModelPoint ? compactForecastPoint(closestModelPoint) : null,
    current_temp_bias_c: currentBias,
    metar_sample_count: recentMetars.length,
    metar_temp_trend_total_c: tempTrendTotal,
  }

  const temperatureProjection = {
    method: 'ECMWF peak + current METAR/model bias weighting + cloud/precip/dry-air risk adjustment',
    model_peak_c: modelPeakTemp,
    model_peak_time: modelPeakTime,
    latest_metar_temp_c: latestMetarTemp,
    model_temp_at_latest_metar_time_c: modelTempAtLatestMetar,
    current_bias_c: currentBias,
    bias_weight: round(biasWeight, 2),
    adjustments_c: {
      metar_model_bias: round(biasAdjustment, 2),
      cloud_cover_risk: cloudAdjustment,
      precipitation_risk: precipAdjustment,
      dry_air_solar_efficiency: dryAirAdjustment,
    },
    adjusted_peak_baseline_c: adjustedPeak,
    suggested_range_c: adjustedPeak === null ? null : [round(adjustedPeak - uncertainty, 1), round(adjustedPeak + uncertainty, 1)],
    note: 'LLM must explain whether the warming path remains sustainable and may only deviate materially from this baseline if weather variables justify it.',
  }

  return {
    city: input.city,
    localDate: input.localDate ?? input.nwpData.localDate ?? null,
    localTime: input.localTime,
    month: (input.localDate ?? input.nwpData.localDate ?? '').slice(5, 7) || null,
    metar_interpretation_inputs: metarInterpretationInputs,
    nwp_forecast_inputs: nwpForecastInputs,
    comparison_inputs: comparisonInputs,
    temperature_projection: temperatureProjection,
  }
}

function getWeatherTrendJsonShape() {
  return JSON.stringify(
    {
      station_weather_analysis: 'string',
      nwp_weather_drivers: 'string',
      warming_sustainability: 'string',
      likely_high_reasoning: 'string',
      ecmwf_trend_analysis: 'string',
      metar_observation_analysis: 'string',
      model_vs_reality: 'string',
      likely_high_temp_c: {
        range: [0, 0],
        most_likely: 0,
      },
      likely_peak_time: 'string',
      key_factors: ['string'],
      confidence: 'medium',
      summary: 'string',
    },
    null,
    2,
  )
}

function buildMockWeatherTrendAnalysis(input: WeatherTrendInput): WeatherTrendAnalysis {
  const analysisInput = buildAnalysisInput(input)
  return buildFallbackWeatherTrendAnalysis(analysisInput)
}

function buildFallbackWeatherTrendAnalysis(analysisInput: ReturnType<typeof buildAnalysisInput>): WeatherTrendAnalysis {
  const projection: Record<string, unknown> = isRecord(analysisInput?.temperature_projection)
    ? analysisInput.temperature_projection
    : {}
  const metarInputs: Record<string, unknown> = isRecord(analysisInput?.metar_interpretation_inputs)
    ? analysisInput.metar_interpretation_inputs
    : {}
  const nwpInputs: Record<string, unknown> = isRecord(analysisInput?.nwp_forecast_inputs)
    ? analysisInput.nwp_forecast_inputs
    : {}
  const comparisonInputs: Record<string, unknown> = isRecord(analysisInput?.comparison_inputs)
    ? analysisInput.comparison_inputs
    : {}
  const latestMetar: Record<string, unknown> = isRecord(metarInputs['latest']) ? metarInputs['latest'] : {}
  const latestParsed: Record<string, unknown> = isRecord(latestMetar['parsed']) ? latestMetar['parsed'] : {}
  const futureDrivers: Record<string, unknown> = isRecord(nwpInputs['future_weather_drivers'])
    ? nwpInputs['future_weather_drivers']
    : {}
  const mostLikely = toNumber(projection.adjusted_peak_baseline_c) ?? toNumber(projection.model_peak_c) ?? 0
  const suggestedRange = Array.isArray(projection.suggested_range_c)
    ? projection.suggested_range_c
        .map((value: unknown) => toNumber(value))
        .filter((value: number | null): value is number => value !== null)
    : []
  const modelPeakTime = getString(projection.model_peak_time)
  const latestTemp = toNumber(latestMetar['temp_c'])
  const latestDewpoint = toNumber(latestMetar['dewpoint_c'])
  const latestSpread = toNumber(latestMetar['spread_c'])
  const currentBias = toNumber(comparisonInputs['current_temp_bias_c'])
  const maxCloud = toNumber(futureDrivers['max_cloud_cover_pct'])
  const maxPrecip = toNumber(futureDrivers['max_precip_mm'])
  const maxWind = toNumber(futureDrivers['max_wind_speed_10m'])
  const wind = getString(latestParsed.wind) ?? '未知风'
  const clouds = Array.isArray(latestParsed.clouds) && latestParsed.clouds.length ? latestParsed.clouds.join('/') : '无明确云量'
  const weather = Array.isArray(latestParsed.weather) && latestParsed.weather.length ? latestParsed.weather.join('/') : '无显著天气现象'
  const confidence: WeatherTrendAnalysis['confidence'] =
    currentBias !== null && Math.abs(currentBias) <= 0.5 && (maxPrecip ?? 0) <= 0.2 ? 'high' : 'medium'

  return {
    station_weather_analysis:
      `最新 METAR 显示气温 ${latestTemp ?? '--'}°C，露点 ${latestDewpoint ?? '--'}°C，温度露点差 ${latestSpread ?? '--'}°C，风况 ${wind}，云况 ${clouds}，${weather}。`,
    nwp_weather_drivers:
      `ECMWF 给出模型峰值 ${toNumber(projection.model_peak_c) ?? '--'}°C，后续最大云量约 ${maxCloud ?? '--'}%，最大降水约 ${maxPrecip ?? '--'}mm，最大10米风速约 ${maxWind ?? '--'}。`,
    warming_sustainability:
      `${maxPrecip !== null && maxPrecip > 0.2 ? '后续降水信号会压制升温，升温持续性偏弱。' : '后续无明显降水信号，'}${
        maxCloud !== null && maxCloud >= 70 ? '云量偏高，升温可能受限。' : '云量不高，升温路径整体仍可持续。'
      }`,
    likely_high_reasoning:
      `LIKELY HIGH 基于 temperature_projection.adjusted_peak_baseline_c=${mostLikely.toFixed(1)}°C；它由 ECMWF 峰值、当前实况-模型偏差 ${
        currentBias ?? '--'
      }°C、云量/降水风险和干空气效率共同修正得到，不是直接照抄 ECMWF peak。`,
    ecmwf_trend_analysis: `ECMWF 今日高点约在 ${modelPeakTime ?? '未知时间'}，修正基线约 ${mostLikely.toFixed(1)}°C。`,
    metar_observation_analysis: `最近机场实况显示当前气温 ${latestTemp ?? '--'}°C，露点差 ${latestSpread ?? '--'}°C，用于校验模型当前偏差并判断真实升温速度。`,
    model_vs_reality: `当前实况与模型同时间偏差约 ${currentBias ?? '--'}°C，偏差越小表示模型温度曲线越可信。`,
    likely_high_temp_c: {
      range: suggestedRange.length === 2 ? [suggestedRange[0], suggestedRange[1]] : [Number((mostLikely - 0.6).toFixed(1)), Number((mostLikely + 0.6).toFixed(1))],
      most_likely: Number(mostLikely.toFixed(1)),
    },
    likely_peak_time: modelPeakTime ? modelPeakTime.slice(11, 16) : '15:00-17:00',
    key_factors: ['METAR 当前天气', 'ECMWF 风云雨湿变量', '实况-模型偏差修正'],
    confidence,
    summary: `站点当前天气与 ECMWF 变量共同指向最高温约 ${mostLikely.toFixed(1)}°C，峰值时间约 ${
      modelPeakTime ? modelPeakTime.slice(11, 16) : '15:00-17:00'
    }，该数值来自投影基线修正。`,
  }
}

function compactEcmwfModel(input: WeatherTrendInput) {
  const model = input.nwpData.models?.find((item) => item.modelKey === 'ecmwf_ifs') ?? null
  if (!model) return null

  return {
    modelKey: model.modelKey,
    modelLabel: model.modelLabel,
    current: model.current ?? null,
    daily: model.daily ?? null,
    intradayPeak: model.intradayPeak ?? null,
    freshness: model.freshness ?? null,
    hourly: Array.isArray(model.hourly) ? model.hourly : [],
    nextHours: Array.isArray(model.nextHours) ? model.nextHours : [],
  }
}

function isAbortError(error: unknown) {
  if (!(error instanceof Error)) return false
  return error.name === 'AbortError' || error.message.toLowerCase().includes('aborted')
}

async function createChatCompletionWithTimeout(
  client: OpenAI,
  requestParams: Parameters<typeof client.chat.completions.create>[0],
  timeoutMs: number,
) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    return (await client.chat.completions.create(requestParams, {
      signal: controller.signal,
    })) as OpenAI.Chat.Completions.ChatCompletion
  } finally {
    clearTimeout(timeout)
  }
}

export async function runWeatherTrendAnalysis(input: WeatherTrendInput): Promise<WeatherTrendRunResult> {
  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  if (!provider?.apiKey || !provider?.model) {
    throw new Error('DEEPSEEK_OFFICIAL is not configured. Check DEEPSEEK_API_KEY and model settings.')
  }

  const promptInput = buildAnalysisInput(input)
  if (!promptInput) {
    throw new Error('ECMWF model data is missing.')
  }

  if (process.env.WEATHER_ANALYSIS_LLM_TREND_MOCK === '1') {
    const startedAt = Date.now()
    return {
      analysis: buildMockWeatherTrendAnalysis(input),
      analyzedAt: new Date().toISOString(),
      modelName: `${provider.model}:mock`,
      durationMs: Date.now() - startedAt,
      input: promptInput,
      source: 'mock',
    }
  }

  const systemPrompt = [
    '你是一个谨慎的机场天气与最高温趋势分析师。',
    '你只基于用户提供的 METAR 实况、ECMWF 模型变量和 temperature_projection 分析，不要编造外部天气数据。',
    '你的价值不是照抄 ECMWF peak，而是解释站点当前天气、模型预测变量、实况-模型偏差，以及升温轨迹是否可持续。',
    'LIKELY HIGH 必须基于 temperature_projection.adjusted_peak_baseline_c、suggested_range_c 和天气变量修正；如果偏离该基线超过 0.8°C，必须在 likely_high_reasoning 里明确说明原因。',
    '每个 string 字段控制在 60 个中文字以内，key_factors 最多 4 条，每条不超过 18 个中文字，避免输出被截断。',
    '请用中文输出，必须只返回一个严格 JSON 对象，不要 Markdown，不要额外解释，不要包裹 data/analysis/result 外层字段。',
  ].join('\n')

  const userPrompt = [
    '请分析以下机场天气数据。',
    '分析顺序：1) 解读 METAR 报文，说清当前站点天气；2) 解读 ECMWF 的温度、云量、降水、风、湿度/露点等变量；3) 对比实况与模型是否一致；4) 判断影响气温的变量是否支持升温持续；5) 基于 temperature_projection 推算 LIKELY HIGH，而不是直接照抄 ECMWF peak。',
    '必须返回且只能返回如下 JSON 结构，字段名必须完全一致：',
    getWeatherTrendJsonShape(),
    'Input:',
    JSON.stringify(promptInput, null, 2),
  ].join('\n\n')

  const client = new OpenAI({
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
  })

  const startedAt = Date.now()
  const requestParams: Parameters<typeof client.chat.completions.create>[0] = {
    model: provider.model,
    temperature: 0.2,
    max_tokens: 3000,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  }

  let parsed: WeatherTrendAnalysis
  let source: WeatherTrendRunResult['source'] = 'llm'
  let fallbackReason: string | undefined
  try {
    const completion = await createChatCompletionWithTimeout(client, requestParams, 22_000)
    const response = completion.choices[0]?.message?.content || '{}'
    parsed = parseWeatherTrendResponse(response)
  } catch (parseError) {
    if (isAbortError(parseError)) {
      console.warn('[weather-analysis][llm-trend] llm timed out; using deterministic fallback')
      source = 'fallback'
      fallbackReason = parseError instanceof Error ? parseError.message : String(parseError)
      parsed = buildFallbackWeatherTrendAnalysis(promptInput)
    } else {
      console.warn('[weather-analysis][llm-trend] retrying invalid llm json', {
        error: parseError instanceof Error ? parseError.message : String(parseError),
      })
      fallbackReason = parseError instanceof Error ? parseError.message : String(parseError)
      try {
        const repairCompletion = await createChatCompletionWithTimeout(
          client,
          {
            model: provider.model,
            temperature: 0,
            max_tokens: 3000,
            messages: [
              {
                role: 'system',
                content:
                  '你是一个机场天气分析师。只返回合法 JSON 对象，不要 Markdown，不要额外解释。所有 string 字段必须是有内容的中文短句，不能返回空字符串。',
              },
              {
                role: 'user',
                content: [
                  '上一次输出结构无效或超时。请重新基于以下 Input 完整分析。',
                  '字段名必须完全符合这个结构：',
                  getWeatherTrendJsonShape(),
                  '分析要求：先读 METAR 当前天气，再读 ECMWF 风云雨湿和温度曲线，再比较实况与模型，最后基于 temperature_projection 解释 LIKELY HIGH。不要照抄 ECMWF peak。每个 string 字段控制在 60 个中文字以内，key_factors 最多 4 条。',
                  'Input:',
                  JSON.stringify(promptInput, null, 2),
                ].join('\n\n'),
              },
            ],
          },
          12_000,
        )
        parsed = parseWeatherTrendResponse(repairCompletion.choices[0]?.message?.content || '{}')
      } catch (retryError) {
        console.error('[weather-analysis][llm-trend] retry failed; using deterministic fallback', {
          error: retryError instanceof Error ? retryError.message : String(retryError),
        })
        source = 'fallback'
        fallbackReason = retryError instanceof Error ? retryError.message : String(retryError)
        parsed = buildFallbackWeatherTrendAnalysis(promptInput)
      }
    }
  }

  return {
    analysis: parsed,
    analyzedAt: new Date().toISOString(),
    modelName: provider.model,
    durationMs: Date.now() - startedAt,
    input: promptInput,
    source,
    fallbackReason,
  }
}
