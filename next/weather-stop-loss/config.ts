import { executionWallet } from './store'
export function stopConfig(env = process.env) {
  const wallet = executionWallet(env)
  if (!/^0x[a-f0-9]{40}$/.test(wallet)) throw new Error('weather-stop-loss requires POLYMARKET_FUNDER_ADDRESS or POLYMARKET_WALLET_ADDRESS')
  const enabled = env.WEATHER_STOP_LOSS_ENABLED ?? 'true'
  if (!['true','false'].includes(enabled)) throw new Error('WEATHER_STOP_LOSS_ENABLED must be true or false')
  const exitPercent = Number(env.WEATHER_STOP_LOSS_EXIT_PERCENT ?? 50)
  if (!Number.isFinite(exitPercent) || exitPercent <= 0 || exitPercent > 100) throw new Error('invalid WEATHER_STOP_LOSS_EXIT_PERCENT')
  return { wallet,exitPercent,enabled: enabled === 'true' }
}
