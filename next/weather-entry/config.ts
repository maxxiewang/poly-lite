import { isAbsolute } from 'node:path'

export function readWeatherEntryConfig(env: NodeJS.ProcessEnv = process.env) {
  const filename = env.WEATHER_ENTRY_STATE_PATH
  const budget = Number(env.WEATHER_ENTRY_PILOT_BUDGET_USD)
  const maxPrice = Number(env.WEATHER_ENTRY_MAX_PRICE_CENTS) / 100
  const invalid: string[] = []
  if (!filename || !isAbsolute(filename) || /[\r\n\0]/.test(filename)) invalid.push('WEATHER_ENTRY_STATE_PATH')
  if (!Number.isFinite(budget) || budget < 4) invalid.push('WEATHER_ENTRY_PILOT_BUDGET_USD')
  if (!(maxPrice > 0 && maxPrice < 1)) invalid.push('WEATHER_ENTRY_MAX_PRICE_CENTS')
  if (env.WEATHER_ENTRY_MODE && env.WEATHER_ENTRY_MODE !== 'live') invalid.push('WEATHER_ENTRY_MODE')
  return { filename, budget, maxPrice, invalid }
}
