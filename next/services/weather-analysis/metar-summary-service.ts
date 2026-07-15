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
  details: string[]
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

function pickStringArray(value: unknown, fallback: string[]) {
  if (!Array.isArray(value)) return fallback
  const strings = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
  return strings.length ? strings.slice(0, 4) : fallback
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
    summary: '上海上午先升温到27℃，随后阵雨和低云出现，气温回落到24℃，升温节奏被打断。',
    details: [
      '05:00-08:47 气温由24℃升至27℃，说明清晨到上午仍在正常升温。',
      '08:47 后 METAR 开始报告阵雨和云量增多，09:00 起气温回落到25℃附近。',
      '最新 10:00 报文为24℃，露点接近气温，空气偏湿，降水后的回落仍在持续。',
    ],
  }
  const userPayload = {
    output_schema: {
      summary: '一句话，80字以内，直接说明这个城市截至最新 METAR 到底发生了什么天气变化',
      details: '2-4条字符串数组，每条80字以内，按时间顺序解释关键变化和依据',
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
        'The json object must contain exactly these fields: summary (string), details (array of 2 to 4 strings).',
        '用户会提供当天 05:00 起到当前最新时刻的 METAR 报文数组，包含原始 raw_text 和温度/露点等解析字段。',
        '只解释截至最新 METAR 为止已经发生的天气状况，不做未来预报，不给交易建议，不引用 ECMWF/DWD/和风预报。',
        '用户只想知道这个城市天气发生了什么。先用 summary 给出重点结论，再用 details 按时间顺序补充依据。',
        '关注温度变化、降水/天气现象、云量、湿度/露点、风和能见度中真正影响当前判断的部分。',
        '不要把信息平均拆成多个主题；如果某项对结论不重要，就不要展开。',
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
    details: pickStringArray(parsed.details, ['METAR 信息不足，暂时无法形成稳定详情。']),
    analyzedAt: new Date().toISOString(),
    modelName: result.modelName,
    rowCount: rows.length,
    windowStart: rows[0]?.observed_at_local ?? rows[0]?.observed_at_utc ?? null,
    windowEnd: rows[rows.length - 1]?.observed_at_local ?? rows[rows.length - 1]?.observed_at_utc ?? null,
  }
}
