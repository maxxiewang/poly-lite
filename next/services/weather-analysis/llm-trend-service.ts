import OpenAI from 'openai'
import { z } from 'zod'

import { agentConfig } from '@/agent/config'

const weatherTrendSchema = z.object({
  metar_weather_analysis: z.string().min(1),
  ecmwf_forecast_analysis: z.string().min(1),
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

function parseWeatherTrendResponse(response: string) {
  const json = JSON.parse(extractJson(response)) as unknown
  const payload = isRecord(json) && isRecord(json.analysis) ? json.analysis : json
  const parsed = weatherTrendSchema.safeParse(payload)

  if (!parsed.success) {
    throw new Error(`DeepSeek 返回结构不符合约定：${parsed.error.issues.map((issue) => issue.message).join('; ')}`)
  }

  return parsed.data
}

function toNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

function getString(value: unknown) {
  return typeof value === 'string' ? value : null
}

function getRecordNumber(row: Record<string, unknown>, key: string) {
  return toNumber(row[key])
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
  return {
    wind: tokens.find((token) => /^(?:\d{3}|VRB)\d{2,3}(?:G\d{2,3})?(?:KT|MPS)$/.test(token)) ?? null,
    visibility: tokens.find((token) => /^(?:\d{4}|CAVOK)$/.test(token)) ?? null,
    weather: tokens.filter((token) => /^[-+]?((?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS))+$/.test(token)),
    clouds: tokens.filter((token) => /^(FEW|SCT|BKN|OVC|NSC|NCD|SKC|CLR)\d{0,3}/.test(token)),
    altimeter: tokens.find((token) => /^(Q\d{4}|A\d{4})$/.test(token)) ?? null,
  }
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

function getHourFromTimeLabel(value: string | null | undefined) {
  if (!value) return null
  const match = value.match(/(?:T|\s|^)(\d{1,2}):\d{2}/)
  if (!match) return null
  const hour = Number(match[1])
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null
}

function compactEcmwfModel(input: WeatherTrendInput) {
  const model = input.nwpData.models?.find((item) => item.modelKey === 'ecmwf_ifs') ?? null
  if (!model) return null
  const hourly = (Array.isArray(model.hourly) && model.hourly.length ? model.hourly : model.nextHours ?? [])
    .filter(isRecord)
    .map(compactForecastPoint)

  return {
    modelKey: model.modelKey,
    modelLabel: model.modelLabel,
    current: isRecord(model.current) ? compactForecastPoint(model.current) : model.current ?? null,
    daily: model.daily ?? null,
    intradayPeak: model.intradayPeak ?? null,
    freshness: model.freshness ?? null,
    hourly,
  }
}

function buildTemperatureChange(values: Array<number | null | undefined>) {
  const valid = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (valid.length < 2) return null
  return Number((valid[0] - valid[valid.length - 1]).toFixed(1))
}

function buildEcmwfWarmingChain(ecmwf: ReturnType<typeof compactEcmwfModel>, localTime: string | null | undefined) {
  if (!ecmwf?.hourly?.length) return null

  const currentHour = getHourFromTimeLabel(localTime)
  const points = ecmwf.hourly
    .map((point) => ({
      ...point,
      hour: getHourFromTimeLabel(point.time),
    }))
    .filter((point): point is typeof point & { hour: number } => point.hour !== null)

  if (!points.length) return null

  const centerHour = currentHour ?? points[0].hour
  const before = points.filter((point) => point.hour < centerHour).slice(-3)
  const current = points.find((point) => point.hour === centerHour) ?? null
  const after = points.filter((point) => point.hour > centerHour).slice(0, 6)
  const chain = [...before, ...(current ? [current] : []), ...after]

  return {
    currentLocalHour: currentHour,
    aroundCurrent: chain,
    tempChangeNext6hC: buildTemperatureChange([
      after.at(-1)?.temperature_2m,
      current?.temperature_2m ?? before.at(-1)?.temperature_2m,
    ]),
    tempChangePrevious3hC: buildTemperatureChange([
      current?.temperature_2m ?? after[0]?.temperature_2m,
      before[0]?.temperature_2m,
    ]),
  }
}

function buildAnalysisInput(input: WeatherTrendInput) {
  const ecmwf = compactEcmwfModel(input)
  if (!ecmwf) return null
  const metar = input.metarRows.slice(0, 8).filter(isRecord).map((row) => ({
    observed_at_local: getString(row.observed_at_local),
    temp_c: getRecordNumber(row, 'temp_c'),
    dewpoint_c: getRecordNumber(row, 'dewpoint_c'),
    spread_c: getRecordNumber(row, 'spread_c'),
    raw_text: getString(row.raw_text),
    parsed: parseMetarRaw(getString(row.raw_text)),
  }))

  return {
    city: input.city,
    localDate: input.localDate ?? input.nwpData.localDate ?? null,
    localTime: input.localTime,
    ecmwf,
    metar,
    derived: {
      metarLatestMinusPreviousTempC: buildTemperatureChange([metar[0]?.temp_c, metar[1]?.temp_c]),
      metarLatestMinusOldestTempC: buildTemperatureChange(metar.map((row) => row.temp_c)),
      ecmwfWarmingChain: buildEcmwfWarmingChain(ecmwf, input.localTime),
    },
  }
}

function getWeatherTrendJsonShape() {
  return JSON.stringify(
    {
      metar_weather_analysis: 'string',
      ecmwf_forecast_analysis: 'string',
    },
    null,
    2,
  )
}

function buildFallbackWeatherTrendAnalysis(input: ReturnType<typeof buildAnalysisInput>): WeatherTrendAnalysis {
  const latest: Record<string, unknown> = Array.isArray(input?.metar) && isRecord(input.metar[0]) ? input.metar[0] : {}
  const parsed: Record<string, unknown> = isRecord(latest['parsed']) ? latest['parsed'] : {}
  const ecmwf: Record<string, unknown> = isRecord(input?.ecmwf) ? input.ecmwf : {}
  const current: Record<string, unknown> = isRecord(ecmwf['current']) ? ecmwf['current'] : {}
  const peak: Record<string, unknown> = isRecord(ecmwf['intradayPeak']) ? ecmwf['intradayPeak'] : {}
  const derived: Record<string, unknown> = isRecord(input?.derived) ? input.derived : {}
  const rawWeather = Array.isArray(parsed['weather']) && parsed['weather'].length ? parsed['weather'].join('/') : '无显著天气现象'
  const clouds = Array.isArray(parsed['clouds']) && parsed['clouds'].length ? parsed['clouds'].join('/') : '未解析到云量'

  return {
    metar_weather_analysis: `最新 METAR 显示气温 ${latest['temp_c'] ?? '--'}°C，露点 ${latest['dewpoint_c'] ?? '--'}°C，风 ${parsed['wind'] ?? '--'}，能见度 ${parsed['visibility'] ?? '--'}，云量 ${clouds}，${rawWeather}。`,
    ecmwf_forecast_analysis: `ECMWF 当前温度 ${current['temperature_2m'] ?? '--'}°C，峰值约 ${peak['peak_temp_c'] ?? peak['temperature_2m'] ?? '--'}°C；近段 METAR 变温 ${derived['metarLatestMinusOldestTempC'] ?? '--'}°C，用云量、降水、风和湿度判断升温链是否如期延续。`,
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
  if (!promptInput) throw new Error('ECMWF model data is missing.')

  const startedAt = Date.now()
  if (process.env.WEATHER_ANALYSIS_LLM_TREND_MOCK === '1') {
    return {
      analysis: buildFallbackWeatherTrendAnalysis(promptInput),
      analyzedAt: new Date().toISOString(),
      modelName: `${provider.model}:mock`,
      durationMs: Date.now() - startedAt,
      input: promptInput,
      source: 'mock',
    }
  }

  const client = new OpenAI({
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
  })
  const requestParams: Parameters<typeof client.chat.completions.create>[0] = {
    model: provider.model,
    temperature: 0.1,
    max_tokens: 900,
    messages: [
      {
        role: 'system',
        content: [
          '你是一个面向机场天气观察的中文气象解读助手。',
          '用户会提供一个 Input 对象，包含 city、localDate、localTime、metar、ecmwf。',
          'metar 是最近机场实况报文数组，每条可能包含 observed_at_local、temp_c、dewpoint_c、spread_c、raw_text，以及 parsed.wind、parsed.visibility、parsed.weather、parsed.clouds、parsed.altimeter。',
          'ecmwf 是当天 ECMWF 模型数据，可能包含 current、daily、intradayPeak、freshness、hourly；hourly 里可能有 temperature_2m、relative_humidity_2m、dew_point_2m、precipitation、rain、showers、cloud_cover、wind_speed_10m、wind_direction_10m、wind_gusts_10m、pressure_msl。',
          'derived 是服务端预处理的辅助信号，可能包含 metarLatestMinusPreviousTempC、metarLatestMinusOldestTempC、ecmwfWarmingChain；ecmwfWarmingChain.aroundCurrent 是当前本地小时前后若干小时的 ECMWF 链路。',
          '你的任务只有两部分：metar_weather_analysis 解读当前站点天气；ecmwf_forecast_analysis 解读 ECMWF 原本给出的当天走势。',
          'METAR 解读要优先说明风、能见度、天气现象、云量、温度/露点/露点差、气压；不要把 METAR 当成预报。',
          'ECMWF 解读要说明模型对当天温度、云量、降水、湿度/露点、风、气压趋势的判断；同时判断升温链是否仍在延续、升温逻辑有没有改变、是否出现云雨增强/风向风速变化/湿度露点抬升等异常抑温因素、是否大体如期进行。',
          '升温链判断要基于 ecmwf.hourly 与 derived.ecmwfWarmingChain 的连续变化，不要只照抄 intradayPeak 的峰值数字。',
          '不要推算新的最高温，不要修正模型，不要给交易建议，不要比较 ECMWF 与其他模型，不要输出额外字段。',
          '必须只返回合法 JSON 对象，不要 Markdown，不要解释 JSON 之外的内容。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          '请阅读下面的 Input，并返回 JSON。字段必须完全一致：',
          getWeatherTrendJsonShape(),
          '写作要求：每个字段 120 个中文以内，句子要像给业务面板看的天气解读，简洁但不要机械罗列字段；ecmwf_forecast_analysis 必须包含升温链是否延续、是否异常、是否如期进行的判断。',
          'Input:',
          JSON.stringify(promptInput, null, 2),
        ].join('\n\n'),
      },
    ],
  }

  try {
    const completion = await createChatCompletionWithTimeout(client, requestParams, 18_000)
    const analysis = parseWeatherTrendResponse(completion.choices[0]?.message?.content || '{}')
    return {
      analysis,
      analyzedAt: new Date().toISOString(),
      modelName: provider.model,
      durationMs: Date.now() - startedAt,
      input: promptInput,
      source: 'llm',
    }
  } catch (error) {
    console.warn('[weather-analysis][llm-trend] using deterministic fallback', {
      error: error instanceof Error ? error.message : String(error),
      timedOut: isAbortError(error),
    })
    return {
      analysis: buildFallbackWeatherTrendAnalysis(promptInput),
      analyzedAt: new Date().toISOString(),
      modelName: provider.model,
      durationMs: Date.now() - startedAt,
      input: promptInput,
      source: 'fallback',
      fallbackReason: error instanceof Error ? error.message : String(error),
    }
  }
}
