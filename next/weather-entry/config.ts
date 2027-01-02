export function readWeatherEntryConfig(env: NodeJS.ProcessEnv = process.env) {
  const maxSpendUsd = Number(env.WEATHER_ENTRY_MAX_SPEND_USD ?? 5)
  const gtdShares = Number(env.WEATHER_ENTRY_GTD_SHARES ?? 5)
  const maxPrice = Number(env.WEATHER_ENTRY_MAX_PRICE_CENTS ?? 95) / 100
  const maxSpreadCents = Number(env.WEATHER_ENTRY_MAX_SPREAD_CENTS ?? 30)
  const invalid: string[] = []
  const ordersEnabled = env.WEATHER_ENTRY_ORDERS_ENABLED === 'true'
  if (!['false','true'].includes(env.WEATHER_ENTRY_ORDERS_ENABLED ?? 'false')) invalid.push('WEATHER_ENTRY_ORDERS_ENABLED')
  if (ordersEnabled && env.WEATHER_DSH_ORDERS_ENABLED === 'true') invalid.push('WEATHER_DSH_ORDERS_ENABLED')
  const sizing = {
    earlyUsd: maxSpendUsd, earlyShares: gtdShares,
    regularUsd: Number(env.WEATHER_ENTRY_REGULAR_USD ?? 7),
    regularShares: Number(env.WEATHER_ENTRY_REGULAR_GTD_SHARES ?? 7),
  }
  if (!(Number.isFinite(sizing.regularUsd) && sizing.regularUsd > 0)) invalid.push('WEATHER_ENTRY_REGULAR_USD')
  if (!(Number.isFinite(sizing.regularShares) && sizing.regularShares > 0)) invalid.push('WEATHER_ENTRY_REGULAR_GTD_SHARES')
  const signalSource = env.WEATHER_ENTRY_SIGNAL_SOURCE ?? 'mechanical'
  if (signalSource !== 'mechanical') invalid.push('WEATHER_ENTRY_SIGNAL_SOURCE')
  if (!Number.isFinite(maxSpendUsd) || maxSpendUsd <= 0) invalid.push('WEATHER_ENTRY_MAX_SPEND_USD')
  if (!Number.isFinite(gtdShares) || gtdShares <= 0) invalid.push('WEATHER_ENTRY_GTD_SHARES')
  if (!(maxPrice > 0 && maxPrice <= .95)) invalid.push('WEATHER_ENTRY_MAX_PRICE_CENTS')
  if (env.WEATHER_ENTRY_MODE && env.WEATHER_ENTRY_MODE !== 'live') invalid.push('WEATHER_ENTRY_MODE')
  if (!(maxSpreadCents > 0 && maxSpreadCents < 100)) invalid.push('WEATHER_ENTRY_MAX_SPREAD_CENTS')
  return { ordersEnabled, sizing, maxSpendUsd, gtdShares, maxPrice, maxSpreadCents, signalSource, invalid }
}
