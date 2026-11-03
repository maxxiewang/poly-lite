export function readWeatherEntryConfig(env: NodeJS.ProcessEnv = process.env) {
  const budget = Number(env.WEATHER_ENTRY_PILOT_BUDGET_USD)
  const maxPrice = Number(env.WEATHER_ENTRY_MAX_PRICE_CENTS) / 100
  const maxSpreadCents = Number(env.WEATHER_ENTRY_MAX_SPREAD_CENTS ?? 10)
  const invalid: string[] = []
  if (!Number.isFinite(budget) || budget < 4) invalid.push('WEATHER_ENTRY_PILOT_BUDGET_USD')
  if (!(maxPrice > 0 && maxPrice < 1)) invalid.push('WEATHER_ENTRY_MAX_PRICE_CENTS')
  if (env.WEATHER_ENTRY_MODE && env.WEATHER_ENTRY_MODE !== 'live') invalid.push('WEATHER_ENTRY_MODE')
  if (!(maxSpreadCents > 0 && maxSpreadCents < 100)) invalid.push('WEATHER_ENTRY_MAX_SPREAD_CENTS')
  return { budget, maxPrice, maxSpreadCents, invalid }
}
