import { createSecureClient, OrderSide, OrderType, production, relayerApiKey } from '@polymarket/client'
import { privateKey } from '@polymarket/client/viem'
import { http } from 'viem'
import { polygon } from 'viem/chains'

function requireEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let input = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => {
      input += chunk
    })
    process.stdin.on('error', reject)
    process.stdin.on('end', () => resolve(input))
  })
}

async function createClient() {
  const rpcUrl = process.env.POLYGON_RPC_URL?.trim()
  return createSecureClient({
    environment: rpcUrl ? { ...production, rpc: rpcUrl } : production,
    wallet: requireEnv('POLYMARKET_WALLET_ADDRESS'),
    signer: privateKey(
      requireEnv('POLYMARKET_PRIVATE_KEY'),
      rpcUrl
        ? {
            chain: polygon,
            transport: http(rpcUrl),
          }
        : undefined,
    ),
    apiKey: relayerApiKey({
      key: requireEnv('RELAYER_API_KEY'),
      address: requireEnv('RELAYER_API_KEY_ADDRESS'),
    }),
  })
}

async function main() {
  const payload = JSON.parse(await readStdin())
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const amount = Number(payload.amount)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('amount must be positive')
  const maxSpend = Number(payload.maxSpend ?? payload.amount)
  if (!Number.isFinite(maxSpend) || maxSpend < amount) throw new Error('maxSpend must be greater than or equal to amount')
  const orderType = payload.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK

  const client = await createClient()
  const response = await client.placeMarketOrder({
    tokenId: payload.tokenId,
    side: OrderSide.BUY,
    amount: String(amount),
    maxSpend: String(maxSpend),
    orderType,
  })
  process.stdout.write(JSON.stringify(response))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
