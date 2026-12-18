import { localForecastTime } from '../app/api/weather-dashboard/nwp/forecast-time'
import { failMadisHour, madisCities, readMadisHour, saveMadisHour, type MadisHourState } from './archive'
import { decodeMadisObservations, fetchMadisFile, MADIS_HOUR_MS } from './source'

const minute = 60_000

/** Read recent files for late arrivals and recover today's UTC hours after a restart. */
export function madisArchiveHours(now: number) {
  const current = now - now % MADIS_HOUR_MS
  const timezones = Array.from(new Set(madisCities.map((city) => city.timezone)))
  const dates = timezones.map((timezone) => localForecastTime(new Date(now).toISOString(), timezone)!.slice(0, 10))
  const hours: number[] = []
  for (let offset = 0; offset < 26; offset++) {
    const hour = current - offset * MADIS_HOUR_MS
    if (offset >= 3 && !timezones.some((timezone, index) => localForecastTime(new Date(hour).toISOString(), timezone)!.slice(0, 10) === dates[index])) break
    hours.push(hour)
  }
  return hours
}

export function madisHourDue(hour: number, now: number, state?: MadisHourState) {
  if (!state) return true
  const current = now - now % MADIS_HOUR_MS
  // Re-read the working files, and finalize an older hour once it has had time for late arrivals.
  if (hour < current - 2 * MADIS_HOUR_MS && (state.last_success_at ?? 0) >= hour + 3 * MADIS_HOUR_MS && !state.error) return false
  return hour >= current - 2 * MADIS_HOUR_MS
    ? Math.floor(now / minute) > Math.floor(state.checked_at / minute)
    : now - state.checked_at >= 5 * minute
}

export async function collectMadisHour(hour: number, fetchFile = fetchMadisFile) {
  const state = readMadisHour(hour)
  try {
    const file = await fetchFile(hour, state?.last_success_at ? { etag: state.etag, lastModified: state.last_modified } : undefined)
    const rows = file.data ? decodeMadisObservations(file.data, file.checkedAt) : null
    saveMadisHour(hour, file.checkedAt, rows, file.version)
    return { success: true as const, checkedAt: file.checkedAt, unchanged: rows === null }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    failMadisHour(hour, Date.now(), message)
    return { success: false as const, error: message }
  }
}

export async function collectDueMadisHours(now = Date.now(), signal?: AbortSignal) {
  const hours = madisArchiveHours(now).filter((hour) => madisHourDue(hour, now, readMadisHour(hour)))
  let failed = 0
  let checked = 0
  for (let index = 0; index < hours.length && !signal?.aborted; index += 3) {
    const batch = hours.slice(index, index + 3)
    const results = await Promise.allSettled(batch.map((hour) => collectMadisHour(hour)))
    results.forEach((result, offset) => {
      checked++
      if (result.status === 'rejected' || !result.value.success) {
        failed++
        const error = result.status === 'rejected' ? String(result.reason) : result.value.error
        process.stderr.write(`MADIS ${new Date(batch[offset]).toISOString()} ${error}\n`)
      }
    })
  }
  return { checked, failed }
}
