import OpenAI from 'openai'
import { z } from 'zod'

import { agentConfig } from '@/agent/config'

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
  confidence: z.enum(['low', 'medium', 'high']),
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

  const systemPrompt = [
    '你是一个谨慎的机场最高温趋势分析师。',
    '你只基于用户提供的 ECMWF 模型与 METAR 实况分析，不要编造外部天气数据。',
    '目标是判断今天后续温度走势、可能最高温、峰值时间与关键影响因素。',
    '请用中文输出，必须返回严格 JSON，不要 Markdown，不要额外解释。',
  ].join('\n')

  const userPrompt = [
    '请分析以下机场天气数据。',
    '分析顺序：1) 先解读 ECMWF 今日趋势；2) 再解读 METAR 现有实况；3) 比较模型与实况；4) 给出今天可能最高温区间、最可能值、峰值时间与影响因素。',
    '必须返回 JSON 对象，字段为：ecmwf_trend_analysis(string), metar_observation_analysis(string), model_vs_reality(string), likely_high_temp_c({range:[number,number], most_likely:number}), likely_peak_time(string), key_factors(string[]), confidence("low"|"medium"|"high"), summary(string)。',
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
  const parsed = weatherTrendSchema.parse(JSON.parse(extractJson(response)))

  return {
    analysis: parsed,
    analyzedAt: new Date().toISOString(),
    modelName: provider.name,
    durationMs: Date.now() - startedAt,
    input: promptInput,
  }
}
