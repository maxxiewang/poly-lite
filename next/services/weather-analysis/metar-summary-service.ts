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

type MetarSummaryCallResult = {
  parsed: Record<string, unknown> | null
  content: string
  finishReason: string | null
  modelName: string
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

function buildMetarSummaryMessages(input: MetarSummaryInput, rows: ReturnType<typeof normalizeRows>, retry: boolean) {
  const outputExample = {
    summary: '截至最新 METAR，机场以多云或阴天为主，气温逐步升高后趋稳。',
    temperature_trend: '07点以来气温从低位逐步抬升，午后接近当日高点，最新报文显示升温节奏有所放缓。',
    wind_visibility: '风速整体不强，能见度资料未显示明显受限，对升温抑制有限。',
    weather_clouds: '报文显示云量变化是主要实况背景，未见持续强降水信号。',
    operational_notes: '当前重点关注云量、降水现象和温度是否继续贴近高位。',
  }
  const userPayload = {
    output_schema: {
      summary: '80字以内，总结今天截至最新 METAR 的整体天气状态',
      temperature_trend: '100字以内，说明温度从07点到最新的变化、高点或回落',
      wind_visibility: '100字以内，说明风和能见度对体感/升温的影响',
      weather_clouds: '100字以内，说明天气现象、云量、降水或晴阴变化',
      operational_notes: '80字以内，给业务面板看的实况要点，不预测、不交易',
    },
    output_example_json: outputExample,
    city: {
      name: input.cityName ?? null,
      airportCode: input.airportCode ?? null,
      localDate: input.localDate ?? null,
      timezone: input.timezone ?? null,
    },
    metar_rows: rows,
  }

  return [
    {
      role: 'system' as const,
      content: [
        'You are a Chinese airport weather observation analyst.',
        'Return only valid json. The full response must be one json object and must start with { and end with }.',
        'The json object must contain exactly these string fields: summary, temperature_trend, wind_visibility, weather_clouds, operational_notes.',
        '用户会提供当天 07:00 起到当前最新时刻的 METAR 报文数组，包含原始 raw_text 和温度/露点等解析字段。',
        '只解释截至最新 METAR 为止已经发生的天气状况，不做未来预报，不给交易建议，不引用 ECMWF/DWD/和风预报。',
        '重点说明温度走势、露点差/湿度体感、风、能见度、天气现象、云量和可能影响升温的实况因素。',
        '如果报文字段缺失，只基于能确认的信息判断，并明确“未见明显信息”或“资料不足”。',
        'Do not use Markdown, code fences, prose outside json, arrays, nested objects, or extra keys.',
      ].join('\n'),
    },
    {
      role: 'user' as const,
      content: [
        retry
          ? '上一次返回无法解析。请严格只返回一个合法 json object，不要包含任何 json 之外的字符。'
          : '请根据以下输入返回 json。注意：必须只返回 json object。',
        JSON.stringify(userPayload),
      ].join('\n'),
    },
  ]
}

async function callMetarSummaryModel(
  client: OpenAI,
  model: string,
  input: MetarSummaryInput,
  rows: ReturnType<typeof normalizeRows>,
  retry: boolean,
): Promise<MetarSummaryCallResult> {
  const response = await client.chat.completions.create({
    model,
    temperature: 0,
    max_tokens: 1200,
    response_format: { type: 'json_object' },
    messages: buildMetarSummaryMessages(input, rows, retry),
  })
  const choice = response.choices[0]
  const content = choice?.message?.content ?? ''
  const finishReason = choice?.finish_reason ?? null

  if (finishReason === 'length') {
    return {
      parsed: null,
      content,
      finishReason,
      modelName: response.model || model,
    }
  }

  return {
    parsed: content ? parseModelJson(content) : null,
    content,
    finishReason,
    modelName: response.model || model,
  }
}

function logMetarSummaryParseFailure(result: MetarSummaryCallResult, attempt: number) {
  console.warn('[weather-analysis][metar-summary] invalid json response', {
    attempt,
    finishReason: result.finishReason,
    contentPreview: result.content.slice(0, 500),
  })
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

  let result = await callMetarSummaryModel(client, provider.model, input, rows, false)
  if (!result.parsed) {
    logMetarSummaryParseFailure(result, 1)
    result = await callMetarSummaryModel(client, provider.model, input, rows, true)
  }

  if (!result.parsed) {
    logMetarSummaryParseFailure(result, 2)
    if (result.finishReason === 'length') {
      throw new Error('DeepSeek JSON response was truncated. Increase max_tokens or shorten METAR input.')
    }
    if (!result.content.trim()) {
      throw new Error('DeepSeek returned empty JSON content.')
    }
    throw new Error('DeepSeek returned non-JSON content.')
  }

  const parsed = result.parsed

  return {
    summary: pickString(parsed.summary, '暂无可用研判。'),
    temperature_trend: pickString(parsed.temperature_trend, '温度趋势信息不足。'),
    wind_visibility: pickString(parsed.wind_visibility, '风和能见度信息不足。'),
    weather_clouds: pickString(parsed.weather_clouds, '天气现象和云量信息不足。'),
    operational_notes: pickString(parsed.operational_notes, '暂无明确实况要点。'),
    analyzedAt: new Date().toISOString(),
    modelName: result.modelName,
    rowCount: rows.length,
    windowStart: rows[0]?.observed_at_local ?? rows[0]?.observed_at_utc ?? null,
    windowEnd: rows[rows.length - 1]?.observed_at_local ?? rows[rows.length - 1]?.observed_at_utc ?? null,
  }
}
