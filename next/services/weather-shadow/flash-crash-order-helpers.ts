import type { WeatherShadowSignalInput } from './types'

export function centsPrice(value: number) {
  return Math.max(0.01, Math.min(0.99, Math.round(value * 100) / 100))
}

// Keep the GTD limit price and fast-trade confirmation baseline identical.
export function flashCrashNoMid(signal: WeatherShadowSignalInput) {
  if (signal.oldNoNow == null || signal.simulatedEntryPrice == null) return null
  return centsPrice((signal.oldNoNow + signal.simulatedEntryPrice) / 2)
}
