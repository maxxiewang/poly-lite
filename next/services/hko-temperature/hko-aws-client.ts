import type { HkoTemperaturePollResult, HkoTemperatureReading } from './types'

const HKO_AWS_URL = 'https://www.weather.gov.hk/wxinfo/awsgis/latestReadings_AWS1_v2.txt'
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000
const MONTHS = new Map([
  ['January', 0], ['February', 1], ['March', 2], ['April', 3], ['May', 4], ['June', 5],
  ['July', 6], ['August', 7], ['September', 8], ['October', 9], ['November', 10], ['December', 11],
])

function parseNumber(value: string | undefined) {
  if (!value?.trim()) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function requestTimeoutMs() {
  const configured = Number(process.env.HKO_TEMPERATURE_REQUEST_TIMEOUT_MS ?? DEFAULT_REQUEST_TIMEOUT_MS)
  return Number.isFinite(configured) ? Math.max(1_000, Math.floor(configured)) : DEFAULT_REQUEST_TIMEOUT_MS
}

export class HkoAwsRequestError extends Error {
  constructor(message: string, readonly httpStatus: number | null) {
    super(message)
    this.name = 'HkoAwsRequestError'
  }
}

function parseSourceTimestamp(header: string) {
  const match = /^Latest readings recorded at (\d{1,2}):(\d{2}) Hong Kong Time (\d{1,2}) ([A-Za-z]+) (\d{4})$/i.exec(header.trim())
  if (!match) throw new Error(`无法解析 HKO 报文时间: ${header}`)
  const [, hourText, minuteText, dayText, monthText, yearText] = match
  const month = MONTHS.get(monthText)
  if (month == null) throw new Error(`无法解析 HKO 月份: ${monthText}`)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const day = Number(dayText)
  const year = Number(yearText)
  const date = new Date(Date.UTC(year, month, day, hour - 8, minute))
  if (Number.isNaN(date.getTime())) throw new Error(`无效 HKO 报文时间: ${header}`)
  return { sourceReadingAtHkt: `${yearText}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${minuteText}`, sourceReadingAtIso: date.toISOString() }
}

export function parseHkoAwsReading(body: string): { sourceReadingHeader: string; reading: HkoTemperatureReading } {
  const lines = body.split(/\r?\n/).filter((line) => line.trim())
  const sourceReadingHeader = lines[0] ?? ''
  const headerRow = lines[1]
  if (!headerRow) throw new Error('HKO 响应缺少 CSV 表头')
  const header = headerRow.split(',').map((value) => value.trim())
  const hkoRow = lines.slice(2).find((line) => line.split(',')[0]?.trim() === 'HKO')
  if (!hkoRow) throw new Error('HKO 响应缺少 HKO 站点行')
  const values = hkoRow.split(',').map((value) => value.trim())
  const field = (name: string) => values[header.indexOf(name)]
  const timestamp = parseSourceTimestamp(sourceReadingHeader)
  return {
    sourceReadingHeader,
    reading: {
      ...timestamp,
      temperature: parseNumber(field('TEMP')),
      maxTemperature: parseNumber(field('MAXTEMP')),
      minTemperature: parseNumber(field('MINTEMP')),
      rawHkoRow: hkoRow,
    },
  }
}

export class HkoAwsClient {
  constructor(private readonly url = HKO_AWS_URL, private readonly timeoutMs = requestTimeoutMs()) {}

  async fetchLatest(): Promise<HkoTemperaturePollResult> {
    const requestedAt = new Date().toISOString()
    const startedAt = Date.now()
    const controller = new AbortController()
    let timedOut = false
    const timeout = setTimeout(() => { timedOut = true; controller.abort() }, this.timeoutMs)
    try {
      const response = await fetch(this.url, {
        headers: { Accept: 'text/plain', 'User-Agent': 'poly-lite-hko-temperature/1.0' },
        signal: controller.signal,
      })
      const body = await response.text()
      const respondedAt = new Date().toISOString()
      if (!response.ok) throw new HkoAwsRequestError(`HKO 请求失败: HTTP ${response.status}; ${body.slice(0, 200)}`, response.status)
      let parsed: ReturnType<typeof parseHkoAwsReading>
      try {
        parsed = parseHkoAwsReading(body)
      } catch (error) {
        throw new HkoAwsRequestError(error instanceof Error ? error.message : String(error), response.status)
      }
      const { sourceReadingHeader, reading } = parsed
      return { requestedAt, respondedAt, latencyMs: Date.now() - startedAt, httpStatus: response.status, sourceReadingHeader, reading }
    } catch (error) {
      if (timedOut) throw new HkoAwsRequestError(`HKO 请求超时（${this.timeoutMs}ms）`, null)
      throw error
    } finally {
      clearTimeout(timeout)
    }
  }
}
