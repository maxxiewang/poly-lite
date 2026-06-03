import OpenAI from 'openai'

import { agentConfig } from '@/agent/config'

type MetarSummaryRow = {
  observed_at_utc?: string
  observed_at_local?: string
  temp_c?: number | null
  dewpoint_c?: number | null
  spread_c?: number | null
  raw_text?: string
}

export type MetarSummaryInput = {
  cityName?: string
  airportCode?: string
  localDate?: string
  timezone?: string
  rows?: MetarSummaryRow[]
}

export type MetarSummaryResult = {
  summary: string
  temperature_trend: string
  wind_visibility: string
  weather_clouds: string
  operational_notes: string
  analyzedAt: string
  modelName: string
  rowCount: number
  windowStart: string | null
  windowEnd: string | null
}

function stripCodeFence(value: string) {
  return value
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

function extractFirstJsonObject(value: string) {
  const text = stripCodeFence(value)
  const start = text.indexOf('{')
  if (start < 0) return null

  let depth = 0
  let inString = false
  let escaped = false

  for (let index = start; index < text.length; index += 1) {
    const char = text[index]

    if (escaped) {
      escaped = false
      continue
    }

    if (char === '\\') {
      escaped = true
      continue
    }

    if (char === '"') {
      inString = !inString
      continue
    }

    if (inString) continue

    if (char === '{') depth += 1
    if (char === '}') depth -= 1

    if (depth === 0) return text.slice(start, index + 1)
  }

  return null
}

function pickString(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function normalizeRows(rows: MetarSummaryRow[]) {
  return rows
    .filter((row) => row.raw_text && (row.observed_at_local || row.observed_at_utc))
    .sort((left, right) => String(left.observed_at_utc || left.observed_at_local).localeCompare(String(right.observed_at_utc || right.observed_at_local)))
    .map((row) => ({
      observed_at_local: row.observed_at_local ?? null,
      observed_at_utc: row.observed_at_utc ?? null,
      temp_c: row.temp_c ?? null,
      dewpoint_c: row.dewpoint_c ?? null,
      spread_c: row.spread_c ?? null,
      raw_text: row.raw_text ?? '',
    }))
}

function parseModelJson(content: string) {
  try {
    return JSON.parse(stripCodeFence(content)) as Record<string, unknown>
  } catch {
    const extracted = extractFirstJsonObject(content)
    if (!extracted) return null
    try {
      return JSON.parse(extracted) as Record<string, unknown>
    } catch {
      return null
    }
  }
}

export async function runMetarSummaryAnalysis(input: MetarSummaryInput): Promise<MetarSummaryResult> {
  const provider = agentConfig.llm.DEEPSEEK_OFFICIAL
  if (!provider?.apiKey || !provider?.model) {
    throw new Error('DEEPSEEK_OFFICIAL is not configured. Check DEEPSEEK_API_KEY and model settings.')
  }

  const rows = normalizeRows(input.rows ?? [])
  if (!rows.length) throw new Error('METAR rows are missing.')

  const client = new OpenAI({
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
  })

  const response = await client.chat.completions.create({
    model: provider.model,
    temperature: 0.1,
    max_tokens: 700,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content: [
          '你是一个面向机场天气观察的中文气象研判助手。',
          '你的完整回复必须是一个 JSON object，且必须以 { 开始、以 } 结束。',
          '用户会提供当天 07:00 起到当前最新时刻的 METAR 报文数组，包含原始 raw_text 和温度/露点等解析字段。',
          '只解释截至最新 METAR 为止已经发生的天气状况，不做未来预报，不给交易建议，不引用 ECMWF/DWD/和风预报。',
          '重点说明温度走势、露点差/湿度体感、风、能见度、天气现象、云量和可能影响升温的实况因素。',
          '如果报文字段缺失，只基于能确认的信息判断，并明确“未见明显信息”或“资料不足”。',
          '只允许包含 summary、temperature_trend、wind_visibility、weather_clouds、operational_notes 这 5 个字符串字段。',
          '不要 Markdown，不要代码块，不要 JSON 之外的解释。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          output_schema: {
            summary: '80字以内，总结今天截至最新 METAR 的整体天气状态',
            temperature_trend: '100字以内，说明温度从07点到最新的变化、高点或回落',
            wind_visibility: '100字以内，说明风和能见度对体感/升温的影响',
            weather_clouds: '100字以内，说明天气现象、云量、降水或晴阴变化',
            operational_notes: '80字以内，给业务面板看的实况要点，不预测、不交易',
          },
          city: {
            name: input.cityName ?? null,
            airportCode: input.airportCode ?? null,
            localDate: input.localDate ?? null,
            timezone: input.timezone ?? null,
          },
          metar_rows: rows,
        }),
      },
    ],
  })

  const content = response.choices[0]?.message?.content ?? ''
  const parsed = parseModelJson(content)
  if (!parsed) throw new Error('DeepSeek returned non-JSON content.')

  return {
    summary: pickString(parsed.summary, '暂无可用研判。'),
    temperature_trend: pickString(parsed.temperature_trend, '温度趋势信息不足。'),
    wind_visibility: pickString(parsed.wind_visibility, '风和能见度信息不足。'),
    weather_clouds: pickString(parsed.weather_clouds, '天气现象和云量信息不足。'),
    operational_notes: pickString(parsed.operational_notes, '暂无明确实况要点。'),
    analyzedAt: new Date().toISOString(),
    modelName: response.model || provider.model,
    rowCount: rows.length,
    windowStart: rows[0]?.observed_at_local ?? rows[0]?.observed_at_utc ?? null,
    windowEnd: rows[rows.length - 1]?.observed_at_local ?? rows[rows.length - 1]?.observed_at_utc ?? null,
  }
}
