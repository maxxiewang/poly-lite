export function readWeatherEntryConfig(env: NodeJS.ProcessEnv = process.env) {
  const maxSpendUsd = Number(env.WEATHER_ENTRY_MAX_SPEND_USD ?? 5)
  const gtdShares = Number(env.WEATHER_ENTRY_GTD_SHARES ?? 5)
  const maxPrice = Number(env.WEATHER_ENTRY_MAX_PRICE_CENTS) / 100
  const maxSpreadCents = Number(env.WEATHER_ENTRY_MAX_SPREAD_CENTS ?? 30)
  const invalid: string[] = []
  const signalSource = env.WEATHER_ENTRY_SIGNAL_SOURCE ?? 'mechanical'
  if (!['mechanical', 'dsh'].includes(signalSource)) invalid.push('WEATHER_ENTRY_SIGNAL_SOURCE')
  if (!Number.isFinite(maxSpendUsd) || maxSpendUsd <= 0) invalid.push('WEATHER_ENTRY_MAX_SPEND_USD')
  if (!Number.isFinite(gtdShares) || gtdShares <= 0) invalid.push('WEATHER_ENTRY_GTD_SHARES')
  if (!(maxPrice > 0 && maxPrice < 1)) invalid.push('WEATHER_ENTRY_MAX_PRICE_CENTS')
  if (env.WEATHER_ENTRY_MODE && env.WEATHER_ENTRY_MODE !== 'live') invalid.push('WEATHER_ENTRY_MODE')
  if (!(maxSpreadCents > 0 && maxSpreadCents < 100)) invalid.push('WEATHER_ENTRY_MAX_SPREAD_CENTS')
  return { maxSpendUsd, gtdShares, maxPrice, maxSpreadCents, signalSource, invalid }
}
