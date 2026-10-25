import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { WeatherCity } from '@/app/weather/cities'
import { parseMetarTemperature } from '@/app/weather/metar-temperature'
import type { FineArchive } from '@/app/weather/tomorrow-fine-review'
import { localForecastTime } from './forecast-time'
import { fetchTomorrowFiveMinute, tomorrowAvailability } from './tomorrow'

const iso = z.string().datetime()
const point = z.object({ time: iso, temperature: z.number().finite() })
const recordSchema = z.object({
  version: z.literal(1), cityId: z.number().int(), date: z.string(), capturedAtUtc: iso,
  points: z.array(point), observations: z.array(point.extend({ rawText: z.string() })),
  forecastError: z.string().nullable(), observationError: z.string().nullable(),
})
export function fineArchiveRoot() {
  return process.env.TOMORROW_5M_ARCHIVE_DIR || path.resolve(process.cwd(), '..', 'output', 'weather', 'tomorrow-5m')
}
function dayDirectory(root: string, cityId: number, date: string) {
  if (!Number.isSafeInteger(cityId) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00Z`).toISOString().slice(0, 10) !== date) throw new Error('无效归档日期或城市')
  return path.join(root, String(cityId), date)
}
function publicError(error: unknown) {
  return error instanceof Error && /^HTTP \d{3}$/.test(error.message) ? error.message : '请求失败或无有效数据'
}

export async function captureFineForecast(city: WeatherCity, root = fineArchiveRoot()) {
  if (tomorrowAvailability() !== 'ready') throw new Error('Tomorrow.io 暂未启用或未配置')
  const startedAt = new Date()
  const date = localForecastTime(startedAt.toISOString(), city.timezone)!.slice(0, 10)
  const directory = dayDirectory(root, city.id, date)
  await mkdir(directory, { recursive: true })
  const slot = String(Math.floor(startedAt.getTime() / 300_000) * 300_000)
  const target = path.join(directory, `${slot}.json`)
  const lock = path.join(directory, `${slot}.lock`)
  try { await stat(target); return } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  try { await mkdir(lock) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return
    throw e
  }
  try {
    // Recheck after claiming: another process may have completed the poll.
    try { await stat(target); return } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
    const [forecast, metar] = await Promise.allSettled([
      fetchTomorrowFiveMinute(city),
      (async () => {
        const response = await fetch(`https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(city.airportCode)}&format=json&hours=24`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const raw: unknown = await response.json()
        if (!Array.isArray(raw)) throw new Error('无有效 METAR')
        const observations = raw.flatMap((item) => {
          if (item.icaoId !== city.airportCode || typeof item.rawOb !== 'string') return []
          const time = Date.parse(item.reportTime ?? '')
          const temperature = parseMetarTemperature(item.rawOb, item).tempC
          if (!Number.isFinite(time) || temperature === null || time > Date.now()) return []
          return [{ time: new Date(time).toISOString(), temperature, rawText: item.rawOb }]
        })
        return { raw, observations }
      })(),
    ])
    // Completion time is a conservative availability timestamp for both responses.
    const capturedAtUtc = new Date().toISOString()
    const record = {
      version: 1, cityId: city.id, date, timezone: city.timezone, startedAtUtc: startedAt.toISOString(), capturedAtUtc,
      request: { timesteps: ['5m'], fields: ['temperature'], units: 'metric', startTime: 'now', endTime: 'nowPlus6h' },
      points: forecast.status === 'fulfilled' ? forecast.value.points : [],
      rawForecast: forecast.status === 'fulfilled' ? forecast.value.raw : null,
      observations: metar.status === 'fulfilled' ? metar.value.observations : [],
      rawMetar: metar.status === 'fulfilled' ? metar.value.raw : null,
      forecastError: forecast.status === 'rejected' ? publicError(forecast.reason) : null,
      observationError: metar.status === 'rejected' ? publicError(metar.reason) : null,
    }
    const temporary = path.join(lock, 'poll.json')
    await writeFile(temporary, JSON.stringify(record), 'utf8')
    await rename(temporary, target)
  } finally { await rm(lock, { recursive: true, force: true }) }
}

export async function readFineArchive(city: WeatherCity, date: string, root = fineArchiveRoot()): Promise<FineArchive> {
  const directory = dayDirectory(root, city.id, date)
  let names: string[]
  try { names = await readdir(directory) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    names = []
  }
  const records = await Promise.all(names.filter((name) => /^\d+\.json$/.test(name)).map(async (name) => {
    const parsed = recordSchema.parse(JSON.parse(await readFile(path.join(directory, name), 'utf8')))
    if (parsed.cityId !== city.id || parsed.date !== date) throw new Error('归档城市或日期不匹配')
    return parsed
  }))
  records.sort((a, b) => a.capturedAtUtc.localeCompare(b.capturedAtUtc))
  const observations = new Map<string, FineArchive['observations'][number]>()
  for (const record of records) for (const p of record.observations) {
    if (localForecastTime(p.time, city.timezone)?.slice(0, 10) !== date) continue
    // Keep first-seen versions, never replace them with later corrections.
    if (!observations.has(p.time)) observations.set(p.time, { ...p, firstSeenAt: record.capturedAtUtc })
  }
  return {
    date, timezone: city.timezone,
    snapshots: records.filter((r) => r.points.length).map((r) => ({ capturedAtUtc: r.capturedAtUtc, points: r.points })),
    observations: Array.from(observations.values()).sort((a, b) => a.time.localeCompare(b.time)),
    polls: records.map(({ capturedAtUtc, forecastError, observationError }) => ({ capturedAtUtc, forecastError, observationError })),
  }
}
