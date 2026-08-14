import { createInterface } from 'node:readline'
import { createSecureClient, OrderSide, OrderType, production, relayerApiKey } from '@polymarket/client'
import { privateKey } from '@polymarket/client/viem'
import { http } from 'viem'
import { polygon } from 'viem/chains'

function requireEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

let clientPromise = null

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

async function getClient() {
  if (!clientPromise) {
    clientPromise = createClient().catch((error) => {
      clientPromise = null
      throw error
    })
  }
  return clientPromise
}

function errorPayload(error) {
  return {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : null,
  }
}

async function placeOrder(payload) {
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const client = await getClient()
  if (payload.mode === 'limit') {
    const price = Number(payload.price)
    if (!Number.isFinite(price) || price <= 0 || price >= 1) throw new Error('price must be between 0 and 1')
    const size = Number(payload.size)
    if (!Number.isFinite(size) || size <= 0) throw new Error('size must be positive')
    const expiration = Number(payload.expiration)
    if (!Number.isInteger(expiration) || expiration <= Math.floor(Date.now() / 1000) + 60) {
      throw new Error('expiration must be at least 60 seconds in the future')
    }
    const side = payload.side === 'SELL' ? OrderSide.SELL : OrderSide.BUY
    return client.placeLimitOrder({
      tokenId: payload.tokenId,
      side,
      price: String(price),
      size: String(size),
      expiration,
      postOnly: payload.postOnly === true,
    })
  }

  const amount = Number(payload.amount)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('amount must be positive')
  const maxSpend = Number(payload.maxSpend ?? payload.amount)
  if (!Number.isFinite(maxSpend) || maxSpend < amount) throw new Error('maxSpend must be greater than or equal to amount')
  const orderType = payload.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK
  return client.placeMarketOrder({
    tokenId: payload.tokenId,
    side: OrderSide.BUY,
    amount: String(amount),
    maxSpend: String(maxSpend),
    orderType,
  })
}

async function fetchOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  const client = await getClient()
  return client.fetchOrder({ orderId: payload.orderId })
}

async function cancelOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  const client = await getClient()
  return client.cancelOrder({ orderId: payload.orderId })
}

const rl = createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})

rl.on('line', async (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ id: null, ok: false, error: errorPayload(error) })}\n`)
    return
  }

  try {
    const input = message.input ?? message
    const response = input.action === 'cancel'
      ? await cancelOrder(input)
      : input.action === 'fetch'
        ? await fetchOrder(input)
        : await placeOrder(input)
    process.stdout.write(`${JSON.stringify({ id: message.id ?? null, ok: true, response })}\n`)
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ id: message.id ?? null, ok: false, error: errorPayload(error) })}\n`)
  }
})

rl.on('close', () => {
  process.exit(0)
})
