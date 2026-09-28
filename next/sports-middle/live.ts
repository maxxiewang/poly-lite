import { Chain, ClobClient, OrderType, Side, SignatureTypeV2 } from '@polymarket/clob-client-v2'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { polygon } from 'viem/chains'
import { mkdirSync, openSync, closeSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { prepareUnwind, reconcilePairFills, type PairOrderPlan } from './execution'
import type { OrderBook } from './core'
import { classifyOrderStatus, normalizeConfirmedMatchedShares } from '../scripts/polymarket-order-utils.mjs'

function required(environment: NodeJS.ProcessEnv, name: string) {
  const value = environment[name]?.trim()
  if (!value) throw new Error(`${name} is required for live sports trading`)
  return value
}

/** Dedicated sports connection. Credentials are only loaded on a live run. */
export async function createSportsClobClient(environment: NodeJS.ProcessEnv = process.env) {
  const account = privateKeyToAccount(required(environment, 'POLYMARKET_PRIVATE_KEY') as `0x${string}`)
  const signer = createWalletClient({ account, chain: polygon, transport: http(environment.POLYGON_RPC_URL || undefined) })
  const signatureName = environment.POLYMARKET_SIGNATURE_TYPE?.trim().toUpperCase() || 'POLY_PROXY'
  const signatureType = SignatureTypeV2[signatureName as keyof typeof SignatureTypeV2]
  if (typeof signatureType !== 'number') throw new Error('Invalid POLYMARKET_SIGNATURE_TYPE')
  const options = { host: environment.POLYMARKET_HOST?.trim() || 'https://clob.polymarket.com',
    chain: Chain.POLYGON, signer, signatureType,
    funderAddress: environment.POLYMARKET_FUNDER_ADDRESS?.trim() || required(environment, 'POLYMARKET_WALLET_ADDRESS'),
    throwOnError: true }
  const key = environment.POLYMARKET_API_KEY?.trim()
  const secret = environment.POLYMARKET_API_SECRET?.trim()
  const passphrase = environment.POLYMARKET_API_PASSPHRASE?.trim()
  if ((key || secret || passphrase) && !(key && secret && passphrase)) throw new Error('Incomplete Polymarket API credentials')
  let creds
  if (key && secret && passphrase) creds = { key, secret, passphrase }
  else {
    const publicClient = new ClobClient(options)
    try { creds = await publicClient.deriveApiKey() }
    catch { creds = await publicClient.createApiKey() }
  }
  return new ClobClient({ ...options, creds })
}

type LiveClient = Pick<ClobClient, 'createOrder' | 'postOrders' | 'postOrder' | 'getOrder' | 'getOrderBook' | 'getClobMarketInfo' | 'getTrades'>
export type LivePairResult = { status: 'complete' | 'unfilled' | 'unwound' | 'exposed' | 'unknown';
  fills: [number, number]; orderIds: [string | null, string | null]; unwindOrderId?: string; reason?: string }

function record(path: string, data: unknown, exclusive = false) {
  const fd = openSync(path, exclusive ? 'wx' : 'w', 0o600)
  try { writeFileSync(fd, JSON.stringify(data, null, 2)); } finally { closeSync(fd) }
}

async function matched(client: LiveClient, orderId: string | null, requestedShares: number) {
  if (!orderId) return 0
  for (let attempt = 0; attempt < 5; attempt++) {
    const order = await client.getOrder(orderId)
    const state = classifyOrderStatus(order.status)
    const shares = normalizeConfirmedMatchedShares(order.size_matched, requestedShares, order.original_size)
    if (shares === null) throw new Error(`Invalid confirmed fill or unit for ${orderId}`)
    if (state.terminal) return shares
    await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)))
  }
  throw new Error(`Order ${orderId} did not reach a terminal status`)
}

/** At most one submission per ledger key. An uncertain result is never retried automatically. */
export async function executeLivePair(plan: PairOrderPlan, client: LiveClient, ledgerPath: string,
  maxUnwindLossPerShare: number): Promise<LivePairResult> {
  if (plan.shares !== 5) throw new Error('Sports Middle live mode requires exactly 5 shares per leg')
  if (Date.now() > plan.expiresAt) throw new Error('Sports Middle quote expired')
  mkdirSync(dirname(ledgerPath), { recursive: true })
  record(ledgerPath, { pairId: plan.pairId, status: 'claimed', at: new Date().toISOString() }, true)
  let submitted = false
  let knownOrderIds: [string | null, string | null] = [null, null]
  let knownFills: [number, number] | null = null
  let unwindOrderId: string | null = null
  let submittedAt: number | null = null
  let knownTradeIds: string[] = []
  try {
    // CLOB is authoritative for which outcome each token settles as.
    await Promise.all(plan.legs.map(async leg => {
      const info = await client.getClobMarketInfo(leg.conditionId)
      if (info.c !== leg.conditionId || !Array.isArray(info.t) || info.t.length !== 2 ||
        info.t.filter(token => token.t === leg.tokenId && token.o === leg.outcome).length !== 1 ||
        new Set(info.t.map(token => token.t)).size !== 2) {
        throw new Error(`CLOB token/outcome mismatch for market ${leg.marketId}`)
      }
    }))
    if (Date.now() > plan.expiresAt) throw new Error('Sports Middle quote expired during token verification')
    const signed = await Promise.all(plan.legs.map(leg => client.createOrder({
      tokenID: leg.tokenId, side: Side.BUY, price: leg.maxPrice, size: plan.shares,
    })))
    if (Date.now() > plan.expiresAt) throw new Error('Sports Middle quote expired during signing')
    submitted = true
    submittedAt = Date.now()
    const responses = await client.postOrders(signed.map(order => ({ order, orderType: OrderType.FAK })))
    if (Array.isArray(responses)) {
      knownTradeIds = responses.flatMap(response => response.tradeIDs ?? [])
      knownOrderIds = [responses[0]?.orderID || null, responses[1]?.orderID || null]
    }
    if (!Array.isArray(responses) || responses.length !== 2) throw new Error('CLOB did not return both order responses')
    const orderIds = responses.map(response => response.success && response.orderID ? response.orderID : null) as [string | null, string | null]
    knownOrderIds = orderIds
    if (responses.some((response, index) => !orderIds[index] &&
      (response.success !== false || Boolean(response.orderID) || !response.errorMsg ||
        (response.tradeIDs?.length ?? 0) > 0))) {
      throw new Error('Ambiguous CLOB batch response; manual reconciliation required')
    }
    record(ledgerPath, { pairId: plan.pairId, status: 'submitted', orderIds, responses })
    const fills = await Promise.all(orderIds.map(id => matched(client, id, plan.shares))) as [number, number]
    knownFills = fills
    const state = reconcilePairFills(plan.shares, fills)
    if (state.status === 'complete' || state.status === 'unfilled') {
      const result: LivePairResult = { status: state.status, fills, orderIds }
      record(ledgerPath, result)
      return result
    }
    if (state.status === 'overfilled') throw new Error('Exchange reported overfill; manual reconciliation required')
    const richLeg = fills[0] > fills[1] ? 0 : 1
    const book = await client.getOrderBook(plan.legs[richLeg].tokenId)
    const books = new Map<string, OrderBook>([[plan.legs[richLeg].tokenId, book as OrderBook]])
    const entryCosts = plan.legs.map(leg => leg.maxPrice + .05 * leg.maxPrice * (1 - leg.maxPrice)) as [number, number]
    const unwind = prepareUnwind(plan, fills, entryCosts, books, maxUnwindLossPerShare, .05)
    if (!unwind) {
      const result: LivePairResult = { status: 'exposed', fills, orderIds, reason: 'No bid depth within unwind loss limit' }
      record(ledgerPath, result)
      return result
    }
    const sell = await client.createOrder({ tokenID: unwind.tokenId, side: Side.SELL,
      price: unwind.minSellPrice, size: unwind.shares })
    const sellResponse = await client.postOrder(sell, OrderType.FAK)
    unwindOrderId = sellResponse.success && sellResponse.orderID ? sellResponse.orderID : null
    if (!unwindOrderId) throw new Error('Ambiguous unwind response; manual reconciliation required')
    const exited = await matched(client, unwindOrderId, unwind.shares)
    const result: LivePairResult = { status: exited + 1e-9 >= unwind.shares ? 'unwound' : 'exposed',
      fills, orderIds, unwindOrderId: unwindOrderId ?? undefined,
      reason: exited + 1e-9 >= unwind.shares ? 'Unmatched shares sold; pair was not completed' : `Unwind partial: ${exited}/${unwind.shares} shares sold` }
    record(ledgerPath, result)
    return result
  } catch (error) {
    const possibleTrades: Array<{ id: string; tokenId: string; orderId: string; size: string; matchTime: string }> = []
    let tradeLookupError: string | undefined
    if (submitted && submittedAt !== null) {
      try {
        const results = await Promise.all(plan.legs.map(leg => client.getTrades({ asset_id: leg.tokenId })))
        for (let i = 0; i < results.length; i++) for (const trade of results[i]) {
          const matchMs = Number(trade.match_time) * 1000
          if (trade.asset_id === plan.legs[i].tokenId && trade.side === Side.BUY &&
            trade.trader_side === 'TAKER' && Number.isFinite(matchMs) && matchMs >= submittedAt - 5_000 &&
            (knownTradeIds.length === 0 || knownTradeIds.includes(trade.id) || knownOrderIds.includes(trade.taker_order_id))) {
            possibleTrades.push({ id: trade.id, tokenId: trade.asset_id, orderId: trade.taker_order_id,
              size: trade.size, matchTime: trade.match_time })
          }
        }
      } catch (lookupError) {
        tradeLookupError = lookupError instanceof Error ? lookupError.message : String(lookupError)
      }
    }
    record(ledgerPath, { pairId: plan.pairId, status: 'unknown', submitted,
      orderIds: knownOrderIds, tradeIds: knownTradeIds, possibleTrades, tradeLookupError,
      fills: knownFills, unwindOrderId,
      error: error instanceof Error ? error.message : String(error) })
    throw error
  }
}
