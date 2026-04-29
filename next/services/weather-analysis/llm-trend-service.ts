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
  ecmwf_trend_analysis: z.string(),
  metar_observation_analysis: z.string(),
  model_vs_reality: z.string(),
  likely_high_temp_c: z.object({
    range: z.tuple([z.number(), z.number()]),
    most_likely: z.number(),
  }),
  likely_peak_time: z.string(),
  key_factors: z.array(z.string()),
  confidence: z.preprocess(normalizeConfidence, z.enum(['low', 'medium', 'high'])),
  summary: z.string(),
})

export type WeatherTrendAnalysis = z.infer<typeof weatherTrendSchema>

export type WeatherTrendRunResult = {
  analysis: WeatherTrendAnalysis
  analyzedAt: string
  modelName: string
  durationMs: number
  input: Record<string, unknown>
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

function getWeatherTrendJsonShape() {
  return JSON.stringify(
    {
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
  const ecmwf = compactEcmwfModel(input)
  const hourly = Array.isArray(ecmwf?.hourly) ? ecmwf.hourly : []
  const numericPoints = hourly
    .map((point) => {
      if (!isRecord(point)) return null
      const temp = point.temperature_2m
      const time = point.time
      if (typeof temp !== 'number' || !Number.isFinite(temp) || typeof time !== 'string') return null
      return { temp, time }
    })
    .filter((point): point is { temp: number; time: string } => Boolean(point))
  const modelPeak = numericPoints.reduce<{ temp: number | null; time: string | null }>(
    (best, point) => (best.temp === null || point.temp > best.temp ? { temp: point.temp, time: point.time } : best),
    { temp: null, time: null },
  )
  const metarTemps = input.metarRows
    .map((row) => row.temp_c)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const latestMetar = metarTemps[0] ?? null
  const mostLikely = modelPeak.temp ?? latestMetar ?? 0

  return {
    ecmwf_trend_analysis: `MOCK: ECMWF 今日高点约在 ${modelPeak.time ?? '未知时间'}，模型峰值约 ${mostLikely.toFixed(1)}°C。`,
    metar_observation_analysis: `MOCK: 最近机场实况温度为 ${
      latestMetar === null ? '未知' : `${latestMetar.toFixed(1)}°C`
    }，用于校验模型当前偏差。`,
    model_vs_reality: 'MOCK: 当前实况与模型趋势方向基本一致，仍需关注午后云量、风向与边界层混合变化。',
    likely_high_temp_c: {
      range: [Number((mostLikely - 0.6).toFixed(1)), Number((mostLikely + 0.4).toFixed(1))],
      most_likely: Number(mostLikely.toFixed(1)),
    },
    likely_peak_time: modelPeak.time ? modelPeak.time.slice(11, 16) : '15:00-17:00',
    key_factors: ['ECMWF 日内升温曲线', '最近 METAR 实况偏差', '月份与午后峰值窗口'],
    confidence: 'medium',
    summary: 'MOCK: 今天最高温大概率接近 ECMWF 峰值，若后续实况持续贴近或高于模型，最高温可能靠近区间上沿。',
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
  }
}

export async function runWeatherTrendAnalysis(input: WeatherTrendInput): Promise<WeatherTrendRunResult> {
  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  if (!provider?.apiKey || !provider?.model) {
    throw new Error('DEEPSEEK_OFFICIAL is not configured. Check DEEPSEEK_API_KEY and model settings.')
  }

  const ecmwf = compactEcmwfModel(input)
  if (!ecmwf) {
    throw new Error('ECMWF model data is missing.')
  }

  const promptInput = {
    city: input.city,
    localDate: input.localDate ?? input.nwpData.localDate ?? null,
    localTime: input.localTime,
    month: (input.localDate ?? input.nwpData.localDate ?? '').slice(5, 7) || null,
    ecmwf,
    metarRows: input.metarRows.slice(0, 12),
  }

  if (process.env.WEATHER_ANALYSIS_LLM_TREND_MOCK === '1') {
    const startedAt = Date.now()
    return {
      analysis: buildMockWeatherTrendAnalysis(input),
      analyzedAt: new Date().toISOString(),
      modelName: `${provider.model}:mock`,
      durationMs: Date.now() - startedAt,
      input: promptInput,
    }
  }

  const systemPrompt = [
    '你是一个谨慎的机场最高温趋势分析师。',
    '你只基于用户提供的 ECMWF 模型与 METAR 实况分析，不要编造外部天气数据。',
    '目标是判断今天后续温度走势、可能最高温、峰值时间与关键影响因素。',
    '请用中文输出，必须只返回一个严格 JSON 对象，不要 Markdown，不要额外解释，不要包裹 data/analysis/result 外层字段。',
  ].join('\n')

  const userPrompt = [
    '请分析以下机场天气数据。',
    '分析顺序：1) 先解读 ECMWF 今日趋势；2) 再解读 METAR 现有实况；3) 比较模型与实况；4) 给出今天可能最高温区间、最可能值、峰值时间与影响因素。',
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
    max_tokens: 1200,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  }

  const completion = (await client.chat.completions.create(
    requestParams,
  )) as OpenAI.Chat.Completions.ChatCompletion
  const response = completion.choices[0]?.message?.content || '{}'
  let parsed: WeatherTrendAnalysis
  try {
    parsed = parseWeatherTrendResponse(response)
  } catch (parseError) {
    console.warn('[weather-analysis][llm-trend] retrying invalid llm json', {
      error: parseError instanceof Error ? parseError.message : String(parseError),
    })
    const repairCompletion = (await client.chat.completions.create({
      model: provider.model,
      temperature: 0,
      max_tokens: 1200,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: '你是 JSON 修复器。只返回合法 JSON 对象，不要 Markdown，不要额外解释。',
        },
        {
          role: 'user',
          content: [
            '下面是一次天气分析模型的输出。请在不改变含义的前提下，修复为合法 JSON，并且字段名必须完全符合这个结构：',
            getWeatherTrendJsonShape(),
            '原始输出：',
            response,
          ].join('\n\n'),
        },
      ],
    })) as OpenAI.Chat.Completions.ChatCompletion
    parsed = parseWeatherTrendResponse(repairCompletion.choices[0]?.message?.content || '{}')
  }

  return {
    analysis: parsed,
    analyzedAt: new Date().toISOString(),
    modelName: provider.model,
    durationMs: Date.now() - startedAt,
    input: promptInput,
  }
}
