import { createSecureClient, relayerApiKey } from '@polymarket/client'
import { privateKey } from '@polymarket/client/viem'

function requireEnv(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

export function getPolymarketConfigStatus() {
  const names = [
    'POLYMARKET_PRIVATE_KEY',
    'POLYMARKET_WALLET_ADDRESS',
    'RELAYER_API_KEY',
    'RELAYER_API_KEY_ADDRESS',
  ] as const

  return Object.fromEntries(names.map((name) => [name, Boolean(process.env[name]?.trim())]))
}

export async function createWeatherShadowPolymarketClient() {
  const wallet = requireEnv('POLYMARKET_WALLET_ADDRESS')
  const signer = privateKey(requireEnv('POLYMARKET_PRIVATE_KEY'))
  const apiKey = relayerApiKey({
    key: requireEnv('RELAYER_API_KEY'),
    address: requireEnv('RELAYER_API_KEY_ADDRESS'),
  })

  return createSecureClient({
    wallet,
    signer,
    apiKey,
  })
}
