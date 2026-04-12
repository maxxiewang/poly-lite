import OpenAI from 'openai'
import path from 'path'
import { readFile } from 'fs/promises'
import { z } from 'zod'
import { agentConfig } from '@/agent/config'
import {
  buildBeijingNwpOpinionPayload,
  type BeijingNwpOpinionPayload,
} from '@/services/weather-analysis/beijing-nwp-service'

const beijingLlmAnalysisSchema = z.object({
  analysis_allowed: z.boolean(),
  blocking_reason: z.string(),
  action: z.enum(['NO_LOW', 'NO_HIGH', 'SKIP']),
  chain_assessment: z.object({
    summary: z.string(),
    confidence: z.enum(['low', 'medium', 'high']),
    model_trust: z.enum(['low', 'medium', 'high']),
    time_window_status: z.enum(['optimal', 'degraded', 'expired', 'pre_window']),
    anchor_station: z.string(),
  }),
  supporting_evidence: z.array(z.string()),
  disruptive_evidence: z.array(z.string()),
  trading_bias: z.enum(['bullish', 'cautious bullish', 'neutral', 'cautious bearish', 'bearish']),
  key_invalidation: z.array(z.string()),
  reasoning_notes: z.array(z.string()),
})

export type BeijingLlmAnalysis = z.infer<typeof beijingLlmAnalysisSchema>

export type BeijingLlmRunResult = {
  analysis: BeijingLlmAnalysis
  analyzedAt: string
  modelName: string
  durationMs: number
  input: Record<string, unknown>
}

type BeijingPromptInput = {
  station: 'ZBAA'
  data_source: {
    metar: string
    cma: string
    geovis: string
  }
  metar: {
    current_temp: number | null
    temp_trend_1h: number | null
  }
  cma: {
    temp_trend_3h: number | null
    temp_trend_6h: number | null
  }
  geovis: {
    wind_change_flag: 'stable' | 'changing'
    cloud_flag: 'low' | 'medium' | 'high'
    cloud_trend: 'stable' | 'increasing' | 'decreasing'
    rain_risk: 'low' | 'medium' | 'high'
  }
}

function safeNumber(value: number | null | undefined) {
  return value === null || value === undefined || Number.isNaN(value) ? null : value
}

function round(value: number | null | undefined, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return null
  return Number(value.toFixed(digits))
}

function parseMetarFields(rawText: string | null | undefined) {
  const text = rawText ?? ''
  const windMatch = text.match(/\b(\d{3}|VRB)(\d{2,3})(G(\d{2,3}))?KT\b/)
  const cloudTokens = Array.from(text.matchAll(/\b(FEW|SCT|BKN|OVC|VV)(\d{3})?\b/g)).map((item) => item[1])
  const tempDewMatch = text.match(/\s(M?\d{2})\/(M?\d{2})\b/)

  const parseSigned = (token: string | undefined) => {
    if (!token) return null
    return token.startsWith('M') ? -Number(token.slice(1)) : Number(token)
  }

  let cloudFlag: 'low' | 'medium' | 'high' = 'low'
  if (cloudTokens.some((token) => token === 'OVC' || token === 'BKN' || token === 'VV')) {
    cloudFlag = 'high'
  } else if (cloudTokens.some((token) => token === 'SCT')) {
    cloudFlag = 'medium'
  }

  return {
    temp_c: parseSigned(tempDewMatch?.[1]),
    dewpoint_c: parseSigned(tempDewMatch?.[2]),
    wind_dir_deg: windMatch?.[1] === 'VRB' || !windMatch?.[1] ? null : Number(windMatch[1]),
    cloud_flag: cloudFlag,
  }
}

function computeMetarFeaturePack(rows: BeijingNwpOpinionPayload['metarRows']) {
  const latest = rows[0]
  const previous = rows[1]
  if (!latest) {
    return {
      current_temp: null,
      temp_trend_1h: null,
    }
  }

  const latestParsed = parseMetarFields(latest.raw_text)
  const previousParsed = previous ? parseMetarFields(previous.raw_text) : null
  const currentTemp = safeNumber(latest.temp_c ?? latestParsed.temp_c)
  const previousTemp = previous ? safeNumber(previous.temp_c ?? previousParsed?.temp_c) : null

  return {
    current_temp: currentTemp,
    temp_trend_1h: currentTemp !== null && previousTemp !== null ? round(currentTemp - previousTemp) : null,
  }
}

function findModel(payload: BeijingNwpOpinionPayload, key: string) {
  return payload.models.find((model) => model.modelKey === key) ?? null
}

function computeCmaTrends(payload: BeijingNwpOpinionPayload) {
  const cma = findModel(payload, 'cma_gfs_grapes')
  const current = cma?.current.temperature_2m ?? null
  const plus3h = cma?.nextHours[2]?.temperature_2m ?? null
  const plus6h = cma?.nextHours[5]?.temperature_2m ?? null

  return {
    temp_trend_3h: current !== null && plus3h !== null ? round(plus3h - current) : null,
    temp_trend_6h: current !== null && plus6h !== null ? round(plus6h - current) : null,
  }
}

function computeGeovisRisk(payload: BeijingNwpOpinionPayload) {
  const geovis = payload.geovisChinaSource
  if (!geovis?.current) {
    return {
      wind_change_flag: 'stable' as const,
      cloud_flag: 'low' as const,
      cloud_trend: 'stable' as const,
      rain_risk: 'low' as const,
    }
  }

  const currentWind = geovis.current.wind_direction_10m
  const futureWinds = geovis.nextHours
    .map((item) => item.wind_direction_10m)
    .filter((value): value is number => value !== null)
  const wind_change_flag: 'stable' | 'changing' =
    currentWind !== null &&
    futureWinds.some((value) => Math.abs((((value - currentWind) % 360) + 540) % 360 - 180) >= 45)
      ? 'changing'
      : 'stable'

  const currentCloud = geovis.current.cloud_cover
  const futureClouds = geovis.nextHours
    .map((item) => item.cloud_cover)
    .filter((value): value is number => value !== null)
  const futureCloudMean = futureClouds.length
    ? futureClouds.reduce((sum, value) => sum + value, 0) / futureClouds.length
    : null
  const cloud_flag: 'low' | 'medium' | 'high' =
    currentCloud === null ? 'low' : currentCloud >= 80 ? 'high' : currentCloud >= 40 ? 'medium' : 'low'
  const cloud_trend: 'stable' | 'increasing' | 'decreasing' =
    currentCloud !== null && futureCloudMean !== null && futureCloudMean - currentCloud >= 15
      ? 'increasing'
      : currentCloud !== null && futureCloudMean !== null && futureCloudMean - currentCloud <= -15
        ? 'decreasing'
        : 'stable'

  const precipMax = Math.max(0, ...geovis.nextHours.map((item) => item.precipitation_1h ?? 0))
  const precipSum = geovis.nextHours.reduce((sum, item) => sum + (item.precipitation_1h ?? 0), 0)
  const precipWeatherRisk = geovis.nextHours.some((item) =>
    ['rain', 'shower', 'storm', 'snow'].some((keyword) => (item.weather ?? '').toLowerCase().includes(keyword)),
  )
  const rain_risk: 'low' | 'medium' | 'high' =
    precipMax >= 1 || precipSum >= 2
      ? 'high'
      : precipMax >= 0.2 || precipSum >= 0.5 || precipWeatherRisk
        ? 'medium'
        : 'low'

  return {
    wind_change_flag,
    cloud_flag,
    cloud_trend,
    rain_risk,
  }
}

function buildBeijingPromptInput(payload: BeijingNwpOpinionPayload): BeijingPromptInput {
  const metar = computeMetarFeaturePack(payload.metarRows)
  const cmaTrends = computeCmaTrends(payload)
  const geovisRisk = computeGeovisRisk(payload)

  return {
    station: 'ZBAA',
    data_source: {
      metar: 'aviationweather METAR',
      cma: 'CMA GFS GRAPES',
      geovis: payload.geovisChinaSource?.label ?? 'GeoVis Beijing Chaoyang',
    },
    metar: {
      current_temp: metar.current_temp,
      temp_trend_1h: metar.temp_trend_1h,
    },
    cma: {
      temp_trend_3h: cmaTrends.temp_trend_3h,
      temp_trend_6h: cmaTrends.temp_trend_6h,
    },
    geovis: {
      wind_change_flag: geovisRisk.wind_change_flag,
      cloud_flag: geovisRisk.cloud_flag,
      cloud_trend: geovisRisk.cloud_trend,
      rain_risk: geovisRisk.rain_risk,
    },
  }
}

async function loadBeijingPromptTemplate() {
  const promptPath = path.join(process.cwd(), '..', 'temp', 'weather', 'beijing_zbaa_6h_prompt.md')
  return readFile(promptPath, 'utf8')
}

function extractAction(content: string): 'NO_LOW' | 'NO_HIGH' | 'SKIP' {
  const normalized = content.trim().toUpperCase()
  if (normalized.includes('NO_LOW')) return 'NO_LOW'
  if (normalized.includes('NO_HIGH')) return 'NO_HIGH'
  return 'SKIP'
}

function formatTrendLabel(label: string, value: number | null) {
  if (value === null) return null
  return `${label}=${value > 0 ? '+' : ''}${value}`
}

function buildAnalysisFromAction(action: 'NO_LOW' | 'NO_HIGH' | 'SKIP', input: BeijingPromptInput) {
  const summaryMap = {
    NO_LOW: '北京 ZBAA 未来 6 小时升温链大概率仍可延续。',
    NO_HIGH: '北京 ZBAA 未来 6 小时升温链存在被打断或提前衰竭的风险。',
    SKIP: '北京 ZBAA 当前信号分歧较大，暂不适合直接下结论。',
  } as const

  const tradingBiasMap = {
    NO_LOW: 'bullish',
    NO_HIGH: 'bearish',
    SKIP: 'neutral',
  } as const

  const strongSupport =
    input.metar.temp_trend_1h !== null &&
    input.metar.temp_trend_1h > 0 &&
    input.cma.temp_trend_3h !== null &&
    input.cma.temp_trend_3h > 0 &&
    input.cma.temp_trend_6h !== null &&
    input.cma.temp_trend_6h > 0 &&
    input.geovis.rain_risk === 'low' &&
    input.geovis.cloud_trend !== 'increasing' &&
    input.geovis.wind_change_flag === 'stable'

  const confidence = action === 'SKIP' ? 'low' : strongSupport ? 'high' : 'medium'

  const supporting_evidence = [
    input.metar.temp_trend_1h !== null && input.metar.temp_trend_1h > 0
      ? formatTrendLabel('近1小时升温', input.metar.temp_trend_1h)
      : null,
    input.cma.temp_trend_3h !== null && input.cma.temp_trend_3h > 0
      ? formatTrendLabel('未来3小时趋势', input.cma.temp_trend_3h)
      : null,
    input.cma.temp_trend_6h !== null && input.cma.temp_trend_6h > 0
      ? formatTrendLabel('未来6小时趋势', input.cma.temp_trend_6h)
      : null,
    input.geovis.wind_change_flag === 'stable' ? '风向稳定' : null,
    input.geovis.cloud_trend === 'stable' ? '云量稳定' : null,
    input.geovis.cloud_trend === 'decreasing' ? '云量减少' : null,
    input.geovis.rain_risk === 'low' ? '降水风险低' : null,
  ].filter((item): item is string => Boolean(item))

  const disruptive_evidence = [
    input.geovis.wind_change_flag === 'changing' ? '风向切换风险' : null,
    input.geovis.cloud_trend === 'increasing' ? '云量增加' : null,
    input.geovis.rain_risk === 'medium' ? '降水风险中等' : null,
    input.geovis.rain_risk === 'high' ? '降水风险较高' : null,
    input.cma.temp_trend_3h !== null && input.cma.temp_trend_3h <= 0
      ? formatTrendLabel('未来3小时趋势', input.cma.temp_trend_3h)
      : null,
    input.cma.temp_trend_6h !== null && input.cma.temp_trend_6h <= 0
      ? formatTrendLabel('未来6小时趋势', input.cma.temp_trend_6h)
      : null,
  ].filter((item): item is string => Boolean(item))

  return beijingLlmAnalysisSchema.parse({
    analysis_allowed: true,
    blocking_reason: '',
    action,
    chain_assessment: {
      summary: summaryMap[action],
      confidence,
      model_trust: confidence,
      time_window_status: 'optimal',
      anchor_station: 'ZBAA',
    },
    supporting_evidence,
    disruptive_evidence,
    trading_bias: tradingBiasMap[action],
    key_invalidation: disruptive_evidence.length ? disruptive_evidence : ['signals_mixed'],
    reasoning_notes: [
      `风向状态=${input.geovis.wind_change_flag}`,
      `当前云量等级=${input.geovis.cloud_flag}`,
      `动作=${action}`,
    ],
  })
}

export async function runBeijingLlmAnalysis(): Promise<BeijingLlmRunResult> {
  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  if (!provider?.apiKey || !provider?.model) {
    throw new Error('DEEPSEEK_OFFICIAL is not configured. Check DEEPSEEK_API_KEY and model settings.')
  }

  const [payload, promptTemplate] = await Promise.all([
    buildBeijingNwpOpinionPayload(),
    loadBeijingPromptTemplate(),
  ])

  const input = buildBeijingPromptInput(payload)
  const userPrompt = `${promptTemplate.trim()}\n\nInput:\n\n${JSON.stringify(input, null, 2)}`
  const systemPrompt =
    'You are a careful weather-market analyst. Follow the user instructions exactly and return only one of: NO_LOW, NO_HIGH, SKIP.'

  const client = new OpenAI({
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
  })

  const startedAt = Date.now()
  const requestParams: Parameters<typeof client.chat.completions.create>[0] = {
    model: provider.model,
    temperature: agentConfig.llm.temperature,
    max_tokens: 120,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  }

  if (provider.reasoning ?? true) {
    Object.assign(requestParams, { reasoning: { enabled: true } })
  }

  const completion = (await client.chat.completions.create(
    requestParams,
  )) as OpenAI.Chat.Completions.ChatCompletion
  const response = completion.choices[0]?.message?.content || ''
  const action = extractAction(response)
  const analysis = buildAnalysisFromAction(action, input)

  return {
    analysis,
    analyzedAt: new Date().toISOString(),
    modelName: provider.name,
    durationMs: Date.now() - startedAt,
    input,
  }
}
