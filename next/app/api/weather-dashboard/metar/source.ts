import type { WeatherCity } from '@/app/weather/cities'
import { parseMetarTemperature } from '@/app/weather/metar-temperature'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
type AviationMetarRecord = { icaoId?: string; reportTime?: string; rawOb?: string; temp?: number | null; dewp?: number | null }

export function localParts(date: Date, timezone: string) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date).map((part) => [part.type, part.value]),
  )
  return { year: values.year, month: values.month, day: values.day, hour: values.hour === '24' ? '00' : values.hour, minute: values.minute }
}

export function localDate(date: Date, timezone: string) {
  const parts = localParts(date, timezone)
  return `${parts.year}-${parts.month}-${parts.day}`
}

function airportCode(record: AviationMetarRecord) {
  return record.icaoId?.trim().toUpperCase()
    || record.rawOb?.match(/^(?:(?:METAR|SPECI)\s+)?(?:COR\s+)?([A-Z0-9]{4})\b/i)?.[1]?.toUpperCase()
    || null
}

export function metarRowsForCity(payload: AviationMetarRecord[], city: WeatherCity, date = localDate(new Date(), city.timezone)) {
  return payload
    .filter((record) => airportCode(record) === city.airportCode)
    .map((record) => {
      const observedAt = new Date(record.reportTime || '')
      if (Number.isNaN(observedAt.getTime()) || !record.rawOb) return null
      const parts = localParts(observedAt, city.timezone)
      return {
        observedAtUtc: observedAt.toISOString(),
        observedAtLocal: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,
        localDate: `${parts.year}-${parts.month}-${parts.day}`,
        ...parseMetarTemperature(record.rawOb, record),
        rawText: record.rawOb,
      }
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .filter((row) => row.localDate === date)
    .sort((left, right) => right.observedAtUtc.localeCompare(left.observedAtUtc))
    .map(({ localDate: _localDate, ...row }) => row)
}

export async function fetchMetarBatch(cities: WeatherCity[]) {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const ids = cities.map((city) => city.airportCode).join(',')
      const response = await fetch(`${AVIATION_METAR_URL}?ids=${encodeURIComponent(ids)}&format=json&hours=24`, {
        cache: 'no-store', signal: AbortSignal.timeout(8_000),
      })
      if (!response.ok) throw new Error(`AviationWeather ${response.status}`)
      return await response.json() as AviationMetarRecord[]
    } catch (error) {
      lastError = error
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 350))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('AviationWeather unavailable')
}
