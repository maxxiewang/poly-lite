import { createSecureClient, production, relayerApiKey } from '@polymarket/client'
import { privateKey } from '@polymarket/client/viem'
import { http } from 'viem'
import { polygon } from 'viem/chains'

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
    'POLYGON_RPC_URL',
  ] as const

  return Object.fromEntries(names.map((name) => [name, Boolean(process.env[name]?.trim())]))
}

export async function createWeatherShadowPolymarketClient() {
  const wallet = requireEnv('POLYMARKET_WALLET_ADDRESS')
  const rpcUrl = process.env.POLYGON_RPC_URL?.trim()
  const signer = privateKey(
    requireEnv('POLYMARKET_PRIVATE_KEY'),
    rpcUrl
      ? {
          chain: polygon,
          transport: http(rpcUrl),
        }
      : undefined,
  )
  const apiKey = relayerApiKey({
    key: requireEnv('RELAYER_API_KEY'),
    address: requireEnv('RELAYER_API_KEY_ADDRESS'),
  })
  const environment = rpcUrl ? ({ ...production, rpc: rpcUrl } as typeof production) : production

  return createSecureClient({
    environment,
    wallet,
    signer,
    apiKey,
  })
}
