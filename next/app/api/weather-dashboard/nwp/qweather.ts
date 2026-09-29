import { sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import type { WeatherCity } from '@/app/weather/cities'

type QWeatherHour = {
  forecastTime?: string
  temperature?: { value?: number; unit?: string }
}

type QWeatherResponse = {
  hours?: QWeatherHour[]
}

function localForecastTime(value: string, timezone: string) {
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant)
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`
}

export function parseQWeatherHours(hours: QWeatherHour[] | undefined, timezone: string, date: string) {
  if (!Array.isArray(hours)) return []
  return hours.flatMap((hour) => {
    const value = hour.temperature?.value
    const time = hour.forecastTime && localForecastTime(hour.forecastTime, timezone)
    if (typeof value !== 'number' || !Number.isFinite(value) || !time?.startsWith(`${date}T`)) return []
    if (hour.temperature?.unit && hour.temperature.unit !== '°C' && hour.temperature.unit !== 'C') return []
    return [{ time, temperature: value }]
  }).sort((left, right) => left.time.localeCompare(right.time))
}

export function qweatherAvailability() {
  if (!process.env.QWEATHER_API_HOST?.trim()) return 'unconfigured' as const
  const names = ['QWEATHER_DEVELOPER_ID', 'QWEATHER_PROJECT_ID', 'QWEATHER_KEY_ID', 'QWEATHER_PRIVATE_KEY_PATH'] as const
  return names.every((name) => process.env[name]?.trim()) && existsSync(process.env.QWEATHER_PRIVATE_KEY_PATH!)
    ? 'ready' as const : 'unconfigured' as const
}

export function createQWeatherJwt(developerId: string, projectId: string, keyId: string, privateKey: Buffer, now: number) {
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', kid: keyId })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ iss: developerId, sub: projectId, iat: now - 30, exp: now + 870 })).toString('base64url')
  const unsigned = `${header}.${payload}`
  const signature = sign(null, Buffer.from(unsigned), privateKey).toString('base64url')
  return `${unsigned}.${signature}`
}

async function authorizationHeaders(): Promise<Record<string, string>> {
  const privateKey = await readFile(process.env.QWEATHER_PRIVATE_KEY_PATH!.trim())
  const token = createQWeatherJwt(
    process.env.QWEATHER_DEVELOPER_ID!.trim(),
    process.env.QWEATHER_PROJECT_ID!.trim(),
    process.env.QWEATHER_KEY_ID!.trim(),
    privateKey,
    Math.floor(Date.now() / 1000),
  )
  return { Authorization: `Bearer ${token}` }
}

export async function fetchQWeatherHourly(city: WeatherCity, date: string, forceRefresh: boolean) {
  const host = new URL(process.env.QWEATHER_API_HOST!.trim())
  if (host.protocol !== 'https:' || host.pathname !== '/' || host.search || host.hash) throw new Error('API Host 格式无效')
  const latitude = city.latitude.toFixed(2)
  const longitude = city.longitude.toFixed(2)
  const url = new URL(`/weather/v1/hourly/${latitude}/${longitude}`, host)
  url.searchParams.set('hours', '24')
  const response = await fetch(url, {
    headers: { ...(await authorizationHeaders()), 'Accept-Encoding': 'gzip' },
    ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 600 } }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = await response.json() as QWeatherResponse
  if (!Array.isArray(body.hours)) throw new Error('无有效逐小时温度')
  return {
    key: 'qweather', label: '和风天气',
    points: parseQWeatherHours(body.hours, city.timezone, date),
  }
}
