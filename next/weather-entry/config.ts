export function readWeatherEntryConfig(env: NodeJS.ProcessEnv = process.env) {
  const budget = Number(env.WEATHER_ENTRY_PILOT_BUDGET_USD)
  const maxSpendUsd = Number(env.WEATHER_ENTRY_MAX_SPEND_USD ?? 5)
  const maxPrice = Number(env.WEATHER_ENTRY_MAX_PRICE_CENTS) / 100
  const maxSpreadCents = Number(env.WEATHER_ENTRY_MAX_SPREAD_CENTS ?? 30)
  const invalid: string[] = []
  const validMaxSpend = Number.isFinite(maxSpendUsd) && maxSpendUsd > 0
  if (!validMaxSpend) invalid.push('WEATHER_ENTRY_MAX_SPEND_USD')
  if (!Number.isFinite(budget) || budget <= 0 || (validMaxSpend && budget < maxSpendUsd)) {
    invalid.push('WEATHER_ENTRY_PILOT_BUDGET_USD')
  }
  if (!(maxPrice > 0 && maxPrice < 1)) invalid.push('WEATHER_ENTRY_MAX_PRICE_CENTS')
  if (env.WEATHER_ENTRY_MODE && env.WEATHER_ENTRY_MODE !== 'live') invalid.push('WEATHER_ENTRY_MODE')
  if (!(maxSpreadCents > 0 && maxSpreadCents < 100)) invalid.push('WEATHER_ENTRY_MAX_SPREAD_CENTS')
  return { budget, maxSpendUsd, maxPrice, maxSpreadCents, invalid }
}
