import { createInterface } from 'node:readline'
import { Chain, ClobClient, OrderType, Side, SignatureTypeV2 } from '@polymarket/clob-client-v2'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { polygon } from 'viem/chains'

function requireEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

let clientPromise = null

function signatureType() {
  const value = (process.env.POLYMARKET_SIGNATURE_TYPE?.trim() || 'POLY_PROXY').toUpperCase()
  const types = {
    EOA: SignatureTypeV2.EOA,
    POLY_PROXY: SignatureTypeV2.POLY_PROXY,
    POLY_GNOSIS_SAFE: SignatureTypeV2.POLY_GNOSIS_SAFE,
    POLY_1271: SignatureTypeV2.POLY_1271,
  }
  const type = types[value]
  if (type === undefined) throw new Error('POLYMARKET_SIGNATURE_TYPE must be EOA, POLY_PROXY, POLY_GNOSIS_SAFE, or POLY_1271')
  return type
}

function configuredCredentials() {
  const key = process.env.POLYMARKET_API_KEY?.trim()
  const secret = process.env.POLYMARKET_API_SECRET?.trim()
  const passphrase = process.env.POLYMARKET_API_PASSPHRASE?.trim()
  if (!key && !secret && !passphrase) return null
  if (!key || !secret || !passphrase) throw new Error('POLYMARKET_API_KEY, POLYMARKET_API_SECRET, and POLYMARKET_API_PASSPHRASE must be configured together')
  return { key, secret, passphrase }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

async function deriveOrCreateCredentials(options) {
  const l1Client = new ClobClient(options)
  try {
    // Production wallets normally already have an L2 key. The v2 SDK's
    // createOrDeriveApiKey only calls derive when creation returns an empty
    // response; it does not fall back when /auth/api-key rejects creation.
    // Derive first so an existing wallet never needs a new API-key creation.
    return await l1Client.deriveApiKey()
  } catch (deriveError) {
    try {
      return await l1Client.createApiKey()
    } catch (createError) {
      throw new Error(
        `Unable to derive existing Polymarket API credentials (${errorMessage(deriveError)}) or create new credentials (${errorMessage(createError)}). `
        + 'Configure POLYMARKET_API_KEY, POLYMARKET_API_SECRET, and POLYMARKET_API_PASSPHRASE together if the wallet credentials must be supplied explicitly.',
      )
    }
  }
}

async function createClient() {
  const rpcUrl = process.env.POLYGON_RPC_URL?.trim()
  const signer = createWalletClient({
    account: privateKeyToAccount(requireEnv('POLYMARKET_PRIVATE_KEY')),
    chain: polygon,
    transport: http(rpcUrl),
  })
  const options = {
    host: process.env.POLYMARKET_HOST?.trim() || 'https://clob.polymarket.com',
    chain: Chain.POLYGON,
    signer,
    signatureType: signatureType(),
    funderAddress: process.env.POLYMARKET_FUNDER_ADDRESS?.trim() || requireEnv('POLYMARKET_WALLET_ADDRESS'),
    useServerTime: true,
    throwOnError: true,
  }
  const creds = configuredCredentials() ?? await deriveOrCreateCredentials(options)
  return new ClobClient({ ...options, creds })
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
    const side = payload.side === 'SELL' ? Side.SELL : Side.BUY
    return client.createAndPostOrder({
      tokenID: payload.tokenId,
      side,
      price,
      size,
      expiration,
    }, undefined, OrderType.GTD, payload.postOnly === true)
  }

  const amount = Number(payload.amount)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('amount must be positive')
  const maxSpend = Number(payload.maxSpend ?? payload.amount)
  if (!Number.isFinite(maxSpend) || maxSpend < amount) throw new Error('maxSpend must be greater than or equal to amount')
  const orderType = payload.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK
  return client.createAndPostMarketOrder({
    tokenID: payload.tokenId,
    side: Side.BUY,
    amount,
    price: maxSpend / amount,
    orderType,
  }, undefined, orderType)
}

function matchingTrade(orderId, trade) {
  if (trade.taker_order_id === orderId) return Number(trade.size)
  return (trade.maker_orders ?? [])
    .filter((makerOrder) => makerOrder.order_id === orderId)
    .reduce((total, makerOrder) => total + Number(makerOrder.matched_amount), 0)
}

async function reconcileOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const client = await getClient()
  const attempts = Math.max(1, Math.min(3, Number(payload.attempts) || 1))
  let result = null
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const [orders, trades] = await Promise.all([
      client.getOpenOrders({ id: payload.orderId }, true),
      client.getTrades({ asset_id: payload.tokenId }),
    ])
    const matchedTrades = trades.flatMap((trade) => {
      const size = matchingTrade(payload.orderId, trade)
      return Number.isFinite(size) && size > 0 ? [{ id: trade.id, size, price: Number(trade.price), status: trade.status }] : []
    })
    const filledShares = matchedTrades.reduce((total, trade) => total + trade.size, 0)
    const weightedPrice = filledShares > 0
      ? matchedTrades.reduce((total, trade) => total + trade.size * trade.price, 0) / filledShares
      : null
    result = {
      orderId: payload.orderId,
      openOrder: orders.find((order) => order.id === payload.orderId) ?? null,
      matchedTrades,
      filledShares,
      averageFillPrice: Number.isFinite(weightedPrice) ? weightedPrice : null,
      attempts: attempt,
    }
    if (result.openOrder || result.filledShares > 0 || attempt === attempts) return result
    await new Promise((resolve) => setTimeout(resolve, 300 * attempt))
  }
  return result
}

async function cancelOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  const client = await getClient()
  return client.cancelOrder({ orderID: payload.orderId })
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
      : input.action === 'reconcile'
        ? await reconcileOrder(input)
        : await placeOrder(input)
    process.stdout.write(`${JSON.stringify({ id: message.id ?? null, ok: true, response })}\n`)
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ id: message.id ?? null, ok: false, error: errorPayload(error) })}\n`)
  }
})

rl.on('close', () => {
  process.exit(0)
})
