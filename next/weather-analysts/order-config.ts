export function readDshOrderConfig(env: Partial<NodeJS.ProcessEnv> = process.env) {
  const enabled = env.WEATHER_DSH_ORDERS_ENABLED === 'true'
  const fakAmountUsd = Number(env.WEATHER_DSH_FAK_AMOUNT_USD ?? 7)
  const gtdShares = Number(env.WEATHER_DSH_GTD_SHARES ?? 7)
  const highAskFakAmountUsd = Number(env.WEATHER_DSH_HIGH_ASK_FAK_AMOUNT_USD ?? 5)
  const highAskGtdShares = Number(env.WEATHER_DSH_HIGH_ASK_GTD_SHARES ?? 5)
  const maxPrice = Number(env.WEATHER_DSH_MAX_PRICE_CENTS ?? 99) / 100
  if (enabled) {
    if (!Number.isFinite(fakAmountUsd) || fakAmountUsd <= 0) throw new Error('invalid WEATHER_DSH_FAK_AMOUNT_USD')
    if (!Number.isFinite(gtdShares) || gtdShares <= 0) throw new Error('invalid WEATHER_DSH_GTD_SHARES')
    if (!Number.isFinite(highAskFakAmountUsd) || highAskFakAmountUsd <= 0) throw new Error('invalid WEATHER_DSH_HIGH_ASK_FAK_AMOUNT_USD')
    if (!Number.isFinite(highAskGtdShares) || highAskGtdShares <= 0) throw new Error('invalid WEATHER_DSH_HIGH_ASK_GTD_SHARES')
    if (!(maxPrice > 0 && maxPrice < 1)) throw new Error('invalid WEATHER_DSH_MAX_PRICE_CENTS')
  }
  return { enabled, fakAmountUsd, gtdShares, highAskFakAmountUsd, highAskGtdShares, maxPrice }
}
