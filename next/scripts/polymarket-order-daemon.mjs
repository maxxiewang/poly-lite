import { createInterface } from 'node:readline'
import {
  createSecureClient,
  forkEnvironmentConfig,
  OrderSide,
  OrderType,
  production,
  relayerApiKey,
} from '@polymarket/client'
import { privateKey } from '@polymarket/client/viem'
import { http } from 'viem'
import { polygon } from 'viem/chains'
import { reconcileOrderState, requireAcceptedOrder } from './polymarket-order-utils.mjs'
import { createPriceCappedV2Execution } from './polymarket-v2-execution.mjs'

function requireEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

let clientPromise = null
let v2ExecutionPromise = null

function v2ExecutionEnabled() {
  return process.env.POLYMARKET_CLOB_V2_EXECUTION_ENABLED?.trim().toLowerCase() === 'true'
}

function getV2Execution() {
  if (!v2ExecutionPromise) {
    v2ExecutionPromise = Promise.resolve(createPriceCappedV2Execution()).catch((error) => {
      v2ExecutionPromise = null
      throw error
    })
  }
  return v2ExecutionPromise
}

function configuredCredentials() {
  const key = process.env.POLYMARKET_API_KEY?.trim()
  const secret = process.env.POLYMARKET_API_SECRET?.trim()
  const passphrase = process.env.POLYMARKET_API_PASSPHRASE?.trim()
  if (!key && !secret && !passphrase) return null
  if (!key || !secret || !passphrase) throw new Error('POLYMARKET_API_KEY, POLYMARKET_API_SECRET, and POLYMARKET_API_PASSPHRASE must be configured together')
  return { key, secret, passphrase }
}

async function createClient() {
  const rpcUrl = process.env.POLYGON_RPC_URL?.trim()
  const environment = rpcUrl
    ? forkEnvironmentConfig({ name: 'poly-lite-production', rpc: rpcUrl })
    : production
  const options = {
    environment,
    wallet: process.env.POLYMARKET_FUNDER_ADDRESS?.trim() || requireEnv('POLYMARKET_WALLET_ADDRESS'),
    signer: privateKey(
      requireEnv('POLYMARKET_PRIVATE_KEY'),
      rpcUrl ? { chain: polygon, transport: http(rpcUrl) } : undefined,
    ),
    apiKey: relayerApiKey({
      key: requireEnv('RELAYER_API_KEY'),
      address: requireEnv('RELAYER_API_KEY_ADDRESS'),
    }),
  }
  const credentials = configuredCredentials()
  return createSecureClient(credentials ? { ...options, credentials } : options)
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
  const status = Number(error?.status)
  const retryAfter = Number(error?.retryAfter)
  return {
    name: error instanceof Error ? error.name : null,
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : null,
    status: Number.isFinite(status) ? status : null,
    code: typeof error?.code === 'string' ? error.code : null,
    retryAfter: Number.isFinite(retryAfter) ? retryAfter : null,
  }
}

async function enrichMatchedOrder(client, response, requestedShares) {
  if (response?.status !== 'matched' || typeof response.orderId !== 'string') return response
  try {
    const reconciliation = await reconcileOrderState(
      (orderId) => client.fetchOrder({ orderId }),
      { orderId: response.orderId, attempts: 1, requestedShares },
    )
    return {
      ...response,
      sizeMatched: reconciliation?.filledShares ?? null,
      price: reconciliation?.averageFillPrice ?? null,
      reconciliation,
    }
  } catch {
    // Posting already succeeded. Preserve the accepted response and let the
    // strategy's normal reconciliation path resolve the fill state safely.
    return response
  }
}

async function placeOrder(payload) {
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  if (payload.mode === 'limit') {
    const client = await getClient()
    const price = Number(payload.price)
    if (!Number.isFinite(price) || price <= 0 || price >= 1) throw new Error('price must be between 0 and 1')
    const size = Number(payload.size)
    if (!Number.isFinite(size) || size <= 0) throw new Error('size must be positive')
    const expiration = Number(payload.expiration)
    if (!Number.isInteger(expiration) || expiration <= Math.floor(Date.now() / 1000) + 180) {
      throw new Error('expiration must be at least 3 minutes in the future')
    }
    const side = payload.side === 'SELL' ? OrderSide.SELL : OrderSide.BUY
    const response = requireAcceptedOrder(await client.placeLimitOrder({
      tokenId: payload.tokenId,
      side,
      price,
      size,
      expiration,
      postOnly: payload.postOnly === true,
    }))
    return enrichMatchedOrder(client, response, size)
  }

  if (payload.side === 'SELL') {
    const client = await getClient()
    const shares = Number(payload.shares)
    if (!Number.isFinite(shares) || shares <= 0) throw new Error('shares must be positive')
    const orderType = payload.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK
    const response = requireAcceptedOrder(await client.placeMarketOrder({
      tokenId: payload.tokenId,
      side: OrderSide.SELL,
      shares,
      orderType,
    }))
    return enrichMatchedOrder(client, response, shares)
  }

  const amount = Number(payload.amount)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('amount must be positive')
  const maxSpend = Number(payload.maxSpend ?? payload.amount)
  if (!Number.isFinite(maxSpend) || maxSpend < amount) throw new Error('maxSpend must be greater than or equal to amount')
  const maxPrice = Number(payload.maxPrice)
  if (payload.maxPrice != null && (!Number.isFinite(maxPrice) || maxPrice <= 0 || maxPrice >= 1)) {
    throw new Error('maxPrice must be between 0 and 1')
  }
  const orderType = payload.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK
  if (v2ExecutionEnabled() && payload.maxPrice != null) {
    // Threshold workers supply maxPrice. V2 signs that exact cap rather than
    // asking the SDK to estimate a price from a fresh order-book request.
    return (await getV2Execution()).placeBuy({ tokenId: payload.tokenId, amount, maxSpend, maxPrice })
  }
  const client = await getClient()
  const response = requireAcceptedOrder(await client.placeMarketOrder({
    tokenId: payload.tokenId,
    side: OrderSide.BUY,
    amount,
    maxSpend,
    ...(payload.maxPrice == null ? {} : { maxPrice }),
    orderType,
  }))
  return enrichMatchedOrder(client, response)
}

async function warmExecution(payload) {
  if (!v2ExecutionEnabled()) return { executionAdapter: 'unified-sdk', warmed: false, reason: 'disabled' }
  if (!payload.conditionId || typeof payload.conditionId !== 'string') throw new Error('conditionId is required')
  return (await getV2Execution()).warm({ conditionId: payload.conditionId })
}

async function reconcileOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const client = await getClient()
  return reconcileOrderState(
    (orderId) => client.fetchOrder({ orderId }),
    { orderId: payload.orderId, attempts: payload.attempts, requestedShares: payload.requestedShares },
  )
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

async function cancelTokenOrders(payload) {
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const client = await getClient()
  return client.cancelMarketOrders({ tokenId: payload.tokenId })
}

async function collectPages(paginator, label) {
  const items = []
  let pageCount = 0
  for await (const page of paginator) {
    items.push(...page.items)
    pageCount += 1
    // A temperature token should never approach this limit. Refuse to return
    // incomplete evidence because a truncated empty result could cause a
    // duplicate order.
    if (pageCount >= 20 && page.hasMore) throw new Error(`${label} pagination exceeded 20 pages`)
  }
  return items
}

async function auditOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const client = await getClient()
  const [openOrders, trades] = await Promise.all([
    collectPages(client.listOpenOrders({ tokenId: payload.tokenId }), 'open orders'),
    collectPages(client.listAccountTrades({ tokenId: payload.tokenId }), 'account trades'),
  ])
  return { orderId: payload.orderId, tokenId: payload.tokenId, openOrders, trades, checkedAt: new Date().toISOString() }
}

async function auditToken(payload) {
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const client = await getClient()
  const openOrders = await collectPages(client.listOpenOrders({ tokenId: payload.tokenId }), 'open orders')
  return { tokenId: payload.tokenId, openOrders, checkedAt: new Date().toISOString() }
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
      : input.action === 'warm-v2-execution'
        ? await warmExecution(input)
      : input.action === 'cancel-token-orders'
        ? await cancelTokenOrders(input)
      : input.action === 'audit-order'
        ? await auditOrder(input)
      : input.action === 'audit-token'
        ? await auditToken(input)
      : input.action === 'reconcile'
        ? await reconcileOrder(input)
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
