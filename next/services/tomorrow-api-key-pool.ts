import type { City } from '@/app/weatherlist/types'

export type TomorrowApiKeySlot = {
  name: string
  value: string
}

const KEY_ENV_NAMES = [
  ['A', 'TOMORROW_IO_API_KEY'],
  ['B', 'TOMORROW_IO_API_KEY_2'],
  ['C', 'TOMORROW_IO_API_KEY_3'],
  ['D', 'TOMORROW_IO_API_KEY_4'],
] as const

const cooldownUntilBySlot = new Map<string, number>()

function parseCityKeyMap() {
  const raw = process.env.TOMORROW_IO_CITY_KEY_MAP?.trim()
  if (!raw) return new Map<string, string>()

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return new Map(
      Object.entries(parsed)
        .filter(([, slot]) => typeof slot === 'string')
        .map(([icao, slot]) => [icao.trim().toUpperCase(), String(slot).trim().toUpperCase()]),
    )
  } catch {
    console.warn('[TOMORROW] TOMORROW_IO_CITY_KEY_MAP is invalid JSON; using stable city allocation')
    return new Map<string, string>()
  }
}

function getCooldownMs() {
  const seconds = Number(process.env.TOMORROW_IO_429_COOLDOWN_SECONDS ?? 300)
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 300_000
}

function retryAfterMs(response: Response) {
  const retryAfter = response.headers.get('retry-after')
  if (!retryAfter) return getCooldownMs()
  const seconds = Number(retryAfter)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const retryAt = Date.parse(retryAfter)
  return Number.isFinite(retryAt) ? Math.max(retryAt - Date.now(), getCooldownMs()) : getCooldownMs()
}

export function getTomorrowApiKeySlots(): TomorrowApiKeySlot[] {
  return KEY_ENV_NAMES.flatMap(([name, envName]) => {
    const value = process.env[envName]?.trim()
    return value ? [{ name, value }] : []
  })
}

export function selectTomorrowApiKeySlots(city: City) {
  const slots = getTomorrowApiKeySlots()
  if (!slots.length) throw new Error('Missing Tomorrow.io API key configuration')

  const configuredSlot = city.airportCode ? parseCityKeyMap().get(city.airportCode.toUpperCase()) : null
  const configuredIndex = configuredSlot ? slots.findIndex((slot) => slot.name === configuredSlot) : -1
  const primaryIndex = configuredIndex >= 0 ? configuredIndex : (Math.max(city.id, 1) - 1) % slots.length
  const ordered = [...slots.slice(primaryIndex), ...slots.slice(0, primaryIndex)]
  const now = Date.now()
  const available = ordered.filter((slot) => (cooldownUntilBySlot.get(slot.name) ?? 0) <= now)
  return available.length ? available : ordered
}

export function markTomorrowApiKeyRateLimited(slot: TomorrowApiKeySlot, response: Response) {
  cooldownUntilBySlot.set(slot.name, Date.now() + retryAfterMs(response))
}

export function isTomorrowRateLimited(response: Response) {
  return response.status === 429
}
