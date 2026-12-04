import { createSigningVersionLookup } from './polymarket-market-protocol.mjs'
import { createInterface } from 'node:readline'
import { reconcileOrderState } from './polymarket-order-utils.mjs'
import { createPriceCappedV2Execution, submitWeatherEntryPair } from './polymarket-v2-execution.mjs'

const signingVersionFor = createSigningVersionLookup()
let v2ExecutionPromise = null

function getV2Execution() {
  if (!v2ExecutionPromise) {
    v2ExecutionPromise = Promise.resolve(createPriceCappedV2Execution()).catch((error) => {
      v2ExecutionPromise = null
      throw error
    })
  }
  return v2ExecutionPromise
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

async function placeOrder(payload) {
  const execution = await getV2Execution()
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  let signingVersion
  try { signingVersion = payload.signingVersion ?? await signingVersionFor(payload.tokenId, payload.conditionId) }
  catch (error) { throw Object.assign(error, { name: 'OrderNotSentError' }) }
  if (payload.mode === 'limit') {
    const price = Number(payload.price)
    const size = Number(payload.size)
    const expiration = Number(payload.expiration)
    return execution.placeLimit({ signingVersion, tokenId: payload.tokenId, side: payload.side, price, size, expiration, postOnly: payload.postOnly === true })
  }

  if (payload.side === 'SELL') {
    const shares = Number(payload.shares)
    const minPrice = Number(payload.minPrice)
    if (!Number.isFinite(minPrice) || minPrice <= 0 || minPrice >= 1) throw new Error('SELL FAK requires minPrice between 0 and 1')
    return execution.placeSell({ signingVersion, tokenId: payload.tokenId, shares, minPrice, singlePost: payload.singlePost === true, orderType: payload.orderType === 'FOK' ? 'FOK' : 'FAK' })
  }

  const amount = Number(payload.amount)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('amount must be positive')
  const maxSpend = Number(payload.maxSpend ?? payload.amount)
  if (!Number.isFinite(maxSpend) || maxSpend < amount) throw new Error('maxSpend must be greater than or equal to amount')
  const maxPrice = Number(payload.maxPrice)
  if (payload.maxPrice == null || !Number.isFinite(maxPrice) || maxPrice <= 0 || maxPrice >= 1) throw new Error('V2 BUY FAK requires maxPrice between 0 and 1')
  return execution.placeBuy({ signingVersion, tokenId: payload.tokenId, amount, maxSpend, maxPrice, deadlineMs: payload.deadlineMs, conditionId: payload.conditionId })
}

async function warmExecution(payload) {
  if (!payload.conditionId || typeof payload.conditionId !== 'string') throw new Error('conditionId is required')
  return (await getV2Execution()).warm({ conditionId: payload.conditionId })
}

async function userWsCredentials() {
  return (await getV2Execution()).userWsCredentials()
}

async function reconcileOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const execution = await getV2Execution()
  return reconcileOrderState(
    async (orderId) => {
      const order = await execution.getOrder(orderId)
      return { ...order, sizeMatched: order.size_matched, originalSize: order.original_size }
    },
    { orderId: payload.orderId, attempts: payload.attempts, requestedShares: payload.requestedShares },
  )
}

async function fetchOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  return (await getV2Execution()).getOrder(payload.orderId)
}

async function cancelOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  return (await getV2Execution()).cancelOrder(payload.orderId)
}

async function cancelTokenOrders(payload) {
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  return (await getV2Execution()).cancelTokenOrders(payload.tokenId)
}

async function auditOrder(payload) {
  if (!payload.orderId || typeof payload.orderId !== 'string') throw new Error('orderId is required')
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const execution = await getV2Execution()
  const [openOrders, trades] = await Promise.all([
    execution.getOpenOrders(payload.tokenId),
    execution.getTrades(payload.tokenId),
  ])
  return { orderId: payload.orderId, tokenId: payload.tokenId, openOrders, trades, checkedAt: new Date().toISOString() }
}

async function auditToken(payload) {
  if (!payload.tokenId || typeof payload.tokenId !== 'string') throw new Error('tokenId is required')
  const openOrders = await (await getV2Execution()).getOpenOrders(payload.tokenId)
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
    const response = input.action === 'weather-entry-pair'
      ? await submitWeatherEntryPair(await getV2Execution(), input)
      : input.action === 'token-balance'
      ? await (await getV2Execution()).getTokenBalance(input.tokenId, await signingVersionFor(input.tokenId))
      : input.action === 'cancel'
      ? await cancelOrder(input)
      : input.action === 'user-ws-credentials'
        ? await userWsCredentials()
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
