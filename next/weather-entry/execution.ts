import { randomUUID } from 'node:crypto'
import {
  auditPolymarketOrder, auditPolymarketToken, cancelPolymarketOrder, placePolymarketFakOrder, placeWeatherEntryPair,
  reconcilePolymarketOrder, warmPolymarketBuyExecution,
} from '../services/polymarket/fak-order-client'
import { orderRecoveryEvidence, type OrderRecoveryAudit } from '../services/polymarket/order-recovery'
import { getAsk, getEvents, parseMarket, sameBuckets, isLocalMarketDay } from './markets'
import { FLOOR, type Signal } from './strategy'
import { HISTORY_WINDOW_MS } from './price-history'
import type { OrderJournal } from './journal'
import { setTimeout as delay } from 'node:timers/promises'

export type Logger = (event: string, fields?: Record<string, unknown>) => void
type Settings = { maxSpendUsd: number; gtdShares?: number; maxPrice: number; maxSpreadCents: number; journal: OrderJournal }
type MarketCheckFailure = 'market_stream_changed' | 'stream_ask_missing' | 'stream_ask_above_cap' | 'stream_ask_below_threshold' | 'history_no_longer_qualified' | 'dsh_signal_inactive'

const MAX_READ_MS = 1_750
export const WARM_TIMEOUT_MS = 5_000
const SUBMIT_WINDOW_MS = 5_000

export function weatherEntryGtdPrice(bid: number, ask: number, tick: number, cap: number) {
  const bidTicks = Math.floor(bid / tick + 1e-8)
  const belowAsk = Math.ceil(ask / tick - 1e-8) - 1
  const improvement = Math.max(1, Math.floor((ask - bid) / (3 * tick) + 1e-8))
  const ticks = Math.min(bidTicks + improvement, belowAsk, Math.floor((bid + .05) / tick + 1e-8),
    Math.floor(cap / tick + 1e-8))
  return ticks > bidTicks ? Number((ticks * tick).toFixed(8)) : null
}

const knownErrors = new Set([
  'price_history_http_error', 'invalid_price_history', 'conflicting_price_history', 'gamma_http_error', 'book_http_error', 'invalid_gamma_response', 'invalid_book_identity', 'invalid_bucket_identity',
  'invalid_bucket_set', 'missing_order_id', 'invalid_mode', 'submit_window_expired', 'execution_timeout', 'market_stream_changed',
  'stream_ask_missing', 'stream_ask_above_cap', 'stream_ask_below_threshold', 'history_no_longer_qualified',
  'warm_queue_timeout', 'warm_execution_timeout', 'dsh_signal_inactive', 'dsh_book_stale',
  'invalid_open_orders_token', 'open_orders_market_http_error', 'invalid_open_orders_market',
])
const transportCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ERR_NETWORK',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET'])

export function errorFields(error: unknown) {
  const value = error as { name?: unknown; message?: unknown; status?: unknown; code?: unknown }
  const message = typeof value?.message === 'string' ? value.message : ''
  const category = knownErrors.has(message) ? message
    : message.startsWith('manual_trading_control:') ? 'manual_trading_block'
    : message.includes('has not warmed') ? 'execution_not_warmed'
    : message.includes('window ended') ? 'submit_window_expired'
    : /\benv(?:ironment)?\b.*(?:required|missing)|\bmissing\b.*\bPOLYMARKET_/i.test(message) ? 'execution_config_missing'
    : value?.name === 'TimeoutError' ? 'network_timeout'
    : 'request_failed'
  return { errorCategory: category, errorName: typeof value?.name === 'string' && /^[\w]{1,40}$/.test(value.name) ? value.name : undefined,
    httpStatus: typeof value?.status === 'number' ? value.status : undefined,
    errorCode: typeof value?.code === 'string' && /^[A-Z0-9_-]{1,40}$/.test(value.code) ? value.code : undefined }
}

function isTransientRequestError(error: unknown) {
  const { httpStatus, errorName, errorCode } = errorFields(error)
  const causeCode = (error as { cause?: { code?: string } } | null)?.cause?.code
  return httpStatus === 408 || httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500) ||
    errorName === 'TimeoutError' || transportCodes.has(errorCode ?? causeCode ?? '') ||
    (error instanceof TypeError && error.message === 'fetch failed')
}

function retryAfterMs(error: unknown) {
  const value = (error as { retryAfter?: number | string } | null)?.retryAfter
  if (value == null || value === '') return undefined
  const seconds = Number(value)
  const milliseconds = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(String(value)) - Date.now()
  return Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : undefined
}

async function bounded<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('execution_timeout')), milliseconds)
    })])
  } finally { clearTimeout(timer) }
}

// Retry read-side transport failures only. The submit path never uses this helper.
export async function readWithRetry<T>(
  request: (timeoutMs: number) => Promise<T>, onRetry: (error: unknown, delayMs: number) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request(MAX_READ_MS)
    } catch (error) {
      if (!isTransientRequestError(error) || attempt >= 2) throw error
      const backoffMs = Math.max(retryAfterMs(error) ?? 0, 250 + Math.floor(Math.random() * 250))
      if (backoffMs > 3_000) throw error
      onRetry(error, backoffMs)
      await delay(backoffMs)
    }
  }
}

export async function handleSignal(signal: Signal, settings: Settings,
  checkMarket: (maxPrice: number, bookAt: number) => MarketCheckFailure | undefined, log: Logger) {
  const { market, bucket, ask } = signal
  const { maxSpendUsd } = settings
  const signalId = signal.dsh ? `weather-dsh:${market.key}:${signal.dsh.runId}` : `weather-floor65:${market.key}`
  const context = { attemptId: signal.attemptId ?? randomUUID(), signalId, cityId: market.city.id, city: market.city.nameCn, day: market.day, slug: market.slug,
    token: bucket?.token, bucket: bucket?.label, conditionId: bucket?.conditionId }
  const event = (name: string, fields?: Record<string, unknown>) => log(name, { ...context, ...fields })
  event('first_touch', { triggerAt: new Date(signal.at).toISOString(), threshold: market.city.threshold,
    previousAsk: signal.previousAsk, triggerAsk: ask, historySamples: signal.dsh ? undefined : signal.samples, historyMinimum: signal.dsh ? undefined : signal.minimum,
    historySource: signal.dsh ? undefined : 'prices-history', dsh: signal.dsh, recovery: signal.recovery, historyAt: signal.historyAt,
    historyWindowStartAt: signal.historyAt === undefined ? undefined : signal.historyAt - HISTORY_WINDOW_MS,
    historyFloor: signal.dsh ? undefined : FLOOR, historyFloorEvidence: signal.historyFloorEvidence,
    historyFetchedAt: signal.historyFetchedAt, newestHistoryAt: signal.newestHistoryAt,
    openingVerified: signal.openingVerified, reason: signal.reason })
  if (!bucket || (ask === undefined && !signal.recovery) || signal.reason !== 'qualified') return
  if (!isLocalMarketDay(market)) { event('pre_submit', {reason:'not_local_today'}); return }
  const retryMaxPrice = signal.recovery?.maxPrice
  const comparisonMaxPrice = settings.maxPrice
  let stage = 'market_refresh'
  let claimed = false
  let guardPasses = 0
  let marketReadMs: number | undefined
  let warmStartedAt: number | undefined
  let executionWarmMs: number | undefined
  let dispatchAt: number | undefined
  let queuedAt: number | undefined
  const marketReadStart = Date.now()
  let orderId: string | null = null
  try {
    let readRetries = 0
    const read = <T>(source: string, request: (timeoutMs: number) => Promise<T>) =>
      readWithRetry(request, (error, delayMs) => {
        readRetries++
        event('pre_submit_read_retry', { source, delayMs, ...errorFields(error) })
      })
    stage = 'execution_warm'
    const warmStart = Date.now()
    warmStartedAt = warmStart
    let gammaReadMs = 0
    const [gamma, warm] = await Promise.allSettled([
      read('gamma', timeout => getEvents([market.slug], timeout))
        .then(result => { gammaReadMs = Date.now() - marketReadStart; return result }),
      warmPolymarketBuyExecution({ conditionId: bucket.conditionId }, WARM_TIMEOUT_MS)
        .then(() => { executionWarmMs = Date.now() - warmStart }),
    ])
    if (gamma.status === 'rejected') {
      stage = 'gamma_read'
      throw gamma.reason
    }
    if (warm.status === 'rejected') throw warm.reason
    const events = gamma.value
    stage = 'gamma_read'
    const latest = events.length === 1 && parseMarket(market, events[0])
    marketReadMs = gammaReadMs
    for (let refreshed = false; ; refreshed = true) {
      stage = 'final_book_read'
      const bookReadStart = Date.now()
      const book = await read('book', timeout => getAsk(bucket.token, timeout))
      marketReadMs += Date.now() - bookReadStart
      stage = 'pre_submit'
      const checkedAt = Date.now()
      const bookAgeMs = checkedAt - book.at
      const aboveCap = book.best && book.best.price >= comparisonMaxPrice
      const maxPrice = Number(((Math.ceil(comparisonMaxPrice / book.tick - 1e-9) - 1) * book.tick).toFixed(8))
      const spreadCents = book.best && book.bestBid !== null ? (book.best.price - book.bestBid) * 100 : null
      const decision = !isLocalMarketDay(market) ? 'not_local_today'
        : !latest || !sameBuckets(latest, market) || !latest.accepting ? 'market_not_accepting'
        : !book.best ? 'ask_missing'
        : !Number.isSafeInteger(book.at) || book.at <= 0 || bookAgeMs < -1_000 ? 'invalid_book_timestamp'
        : book.best.price < market.city.threshold ? 'recovery_ask_below_threshold'
        : book.bestBid === null ? 'bid_missing'
        : book.bestBid <= .60 ? 'bid_at_or_below_60'
        : signal.dsh && bookAgeMs > 15_000 ? 'dsh_book_stale'
        : spreadCents! < 0 ? 'crossed_book'
        : spreadCents! > settings.maxSpreadCents + 1e-9 ? 'spread_above_cap'
        : aboveCap ? 'ask_above_cap'
        : !Number.isFinite(book.minSize) || book.minSize <= 0 || !Number.isFinite(book.tick) || book.tick <= 0 ? 'market_constraints_missing'
        : Math.abs(maxPrice / book.tick - Math.round(maxPrice / book.tick)) > 1e-7 ? 'invalid_price_tick'
        : maxSpendUsd / maxPrice < book.minSize ? 'budget_below_minimum_size'
        : 'ready'
      event('pre_submit', { reason: decision, readRetries, marketReadMs, executionWarmMs, signalAgeMs: Date.now() - signal.at, bestAsk: book.best?.price, bestAskShares: book.best?.size,
        bestBid: book.bestBid, spreadCents, maxSpreadCents: settings.maxSpreadCents,
        triggerAsk: ask, retryMaxPrice, globalMaxPrice: settings.maxPrice, comparisonMaxPrice,
        askOverCap: aboveCap && book.best ? book.best.price - comparisonMaxPrice : undefined,
        bookAgeMs, minOrderSize: book.minSize, tick: book.tick, maxPrice, maxSpendUsd,
        minimumNotionalAtCapUsd: book.minSize * maxPrice,
        estimatedTopLevelNotionalUsd: book.best && Math.min(maxSpendUsd, book.best.size * book.best.price) })
      if (decision !== 'ready') return
      const deadlineMs = checkedAt + SUBMIT_WINDOW_MS
      const guard = () => {
        if (!isLocalMarketDay(market)) throw new Error('not_local_today')
        if (Date.now() >= deadlineMs) throw new Error('submit_window_expired')
        if (signal.dsh && Date.now() - book.at > 15_000) throw new Error('dsh_book_stale')
        const failure = checkMarket(maxPrice, book.at)
        if (failure) throw new Error(failure)
      }
      const failure = checkMarket(maxPrice, book.at)
      if (!refreshed && failure === 'stream_ask_above_cap' && !checkMarket(comparisonMaxPrice, book.at)) {
        readRetries++
        event('pre_submit_read_retry', { source: 'book', reason: failure })
        continue
      }
      guard()
      stage = 'durable_claim'
      const gtdPrice = settings.gtdShares !== undefined && settings.gtdShares >= book.minSize && book.best && book.bestBid !== null
        ? weatherEntryGtdPrice(book.bestBid, book.best.price, book.tick, maxPrice) : null
      const gtd = gtdPrice !== null && settings.gtdShares !== undefined
        ? { price: gtdPrice, shares: settings.gtdShares, expiresAt: Math.floor(checkedAt / 1000) + 30 * 60 } : undefined
      const claim = settings.journal.claim(market.key, signalId, bucket.token, maxSpendUsd, gtd)
      event('order_claim', { reason: claim })
      if (claim !== 'claimed') return
      claimed = true
      stage = 'submit'
      const queued = Date.now()
      queuedAt = queued
      event('order_queued', { signingVersion: bucket.signingVersion, maxPrice, maxSpendUsd, marketReadMs, executionWarmMs, signalAgeMs: queued - signal.at })
      const input = { tokenId: bucket.token, signingVersion: bucket.signingVersion, amount: maxSpendUsd, maxSpend: maxSpendUsd, maxPrice }
      const submissionGuard = { deadlineMs, conditionId: bucket.conditionId, beforeSubmit: () => {
          guard()
          guardPasses++
          if (guardPasses === 2) dispatchAt = Date.now()
      } }
      if (gtd) {
        event('gtd_queued', { ...gtd, bestBid: book.bestBid, bestAsk: book.best?.price })
        await placeWeatherEntryPair({ ...input, gtd }, submissionGuard, result => {
          const gtdId = 'orderId' in result.gtd ? result.gtd.orderId : null
          const gtdStatus = 'error' in result.gtd ? result.gtd.error : 'acknowledged'
          settings.journal.updateGtd(market.key, gtdStatus, gtdId, result.gtd)
          event('gtd_submission', { ...gtd, ...result.gtd, orderId: gtdId, status: gtdStatus })
          if ('error' in result.fak) {
            settings.journal.update(market.key, result.fak.error === 'rejected' ? 'closed' : 'unknown', null, result.fak)
            event(result.fak.error === 'rejected' ? 'order_rejected' : 'order_result_unknown', result.fak)
            return
          }
          orderId = result.fak.orderId
          settings.journal.update(market.key, 'acknowledged', orderId, { status: result.fak.status })
          event('order_acknowledged', { orderId, platformStatus: result.fak.status, elapsedMs: Date.now() - queued,
            queueWaitMs: dispatchAt === undefined ? null : dispatchAt - queued, signalAgeMs: Date.now() - signal.at })
        })
        return
      }
      const submission = placePolymarketFakOrder(input, submissionGuard).then(result => {
        const response = result as { orderId?: string; status?: string }
        if (typeof response?.orderId !== 'string' || !response.orderId) throw new Error('missing_order_id')
        orderId = response.orderId
        settings.journal.update(market.key, 'acknowledged', orderId, { status: response.status })
        event('order_acknowledged', { orderId, platformStatus: response.status, elapsedMs: Date.now() - queued, queueWaitMs: dispatchAt === undefined ? null : dispatchAt - queued,
          signalAgeMs: Date.now() - signal.at })
      })
      await bounded(submission, 12_000)
      return
    }
  } catch (error) {
    const outcome = !claimed ? 'execution_skipped' : guardPasses < 2 ? 'order_not_sent' : 'order_result_unknown'
    const failedAt = Date.now()
    const errorInfo = errorFields(error)
    const requestStage = stage === 'gamma_read' || stage === 'final_book_read' || stage === 'execution_warm'
    const retryable = !claimed && signal.recovery?.source !== 'pre_submit_retry' && (
      (requestStage && isTransientRequestError(error)) ||
      (stage === 'execution_warm' && ['warm_queue_timeout', 'warm_execution_timeout'].includes(errorInfo.errorCategory)) ||
      (stage === 'pre_submit' && ['market_stream_changed', 'stream_ask_missing', 'stream_ask_above_cap', 'stream_ask_below_threshold']
        .includes(errorInfo.errorCategory)))
    const details = { stage, orderId, signalAgeMs: failedAt - signal.at,
      retryablePreSubmit: retryable, comparisonMaxPrice,
      retryNotBefore: retryable ? failedAt + (retryAfterMs(error) ?? 0) : undefined,
      marketReadMs: marketReadMs ?? failedAt - marketReadStart,
      executionWarmMs: executionWarmMs ?? (warmStartedAt === undefined ? undefined : failedAt - warmStartedAt),
      queueWaitMs: queuedAt === undefined ? null : (dispatchAt ?? failedAt) - queuedAt, ...errorInfo }
    if (claimed && outcome === 'order_not_sent') settings.journal.releaseNotSent(market.key)
    else if (claimed) {
      settings.journal.update(market.key, 'unknown', orderId, details)
      settings.journal.updateGtd(market.key, 'unknown', null, details)
    }
    event(outcome, details)
  }
}

export async function reconcileEntryGtd(journal: OrderJournal, log: Logger, inFlight: ReadonlySet<string>,
  gtdOrders = journal.pendingGtd(), orders = { reconcile: reconcilePolymarketOrder, cancel: cancelPolymarketOrder }) {
  for (const claim of gtdOrders) {
    if (inFlight.has(claim.key)) continue
    const { key: cityDay, token, orderId, expiresAt, shares } = claim
    const context = { cityDay, token, orderId, expiresAt }
    if (!orderId) {
      log('gtd_manual_review', context)
      continue
    }
    try {
      const state = await bounded(orders.reconcile({ tokenId: token, orderId, requestedShares: shares }), 8_000) as {
        terminal?: boolean; isOpen?: boolean; filledShares?: number | null; status?: string
      }
      if (state.isOpen && Date.now() >= expiresAt * 1000) {
        await bounded(orders.cancel({ orderId }), 8_000)
        log('gtd_expiry_cancel_requested', context)
      }
      if (state.terminal && state.isOpen === false && typeof state.filledShares === 'number' &&
          state.filledShares >= 0 && state.filledShares <= shares + 1e-6) {
        const details = { ...context, platformStatus: state.status, filledShares: state.filledShares }
        journal.updateGtd(cityDay, 'closed', orderId, details)
        log('gtd_reconciled', details)
      }
    } catch (error) {
      log('gtd_reconcile_failed', { ...context, ...errorFields(error) })
    }
  }
}

export async function reconcile(journal: OrderJournal, log: Logger, inFlight: ReadonlySet<string>) {
  const gtdOrders = journal.pendingGtd()
  const gtdByCityDay = new Map(gtdOrders.map(claim => [claim.key, claim.orderId]))
  await reconcileEntryGtd(journal, log, inFlight, gtdOrders)
  for (const claim of journal.pending()) {
    if (inFlight.has(claim.key)) continue
    const context = { signalId: claim.signal_id, cityDay: claim.key, token: claim.token, orderId: claim.order_id }
    try {
      if (!claim.order_id) {
        const audit = await bounded(auditPolymarketToken({ tokenId: claim.token }), 8_000) as { openOrders?: unknown[] }
        log('reconcile_manual_review', { ...context, reason: 'missing_order_id', openOrders: audit.openOrders?.length })
        continue
      }
      const orderId = claim.order_id
      const state = await bounded(reconcilePolymarketOrder({ orderId, tokenId: claim.token }), 8_000) as {
        terminal?: boolean; filledShares?: number | null; status?: string; order?: { original_size?: string }
      }
      const audit = await bounded(auditPolymarketOrder({ orderId, tokenId: claim.token }), 8_000) as OrderRecoveryAudit
      const sibling = gtdByCityDay.get(claim.key)
      const evidence = orderRecoveryEvidence(sibling ? { ...audit, openOrders: audit.openOrders.filter(order => {
        const value = order as { id?: string; order_id?: string; orderId?: string } | null
        return (value?.id ?? value?.order_id ?? value?.orderId) !== sibling
      }) } : audit, orderId)
      const shares = evidence.filledShares
      const matched = state.filledShares
      const confirmed = state.terminal === true && !evidence.hasOpenOrder &&
        typeof matched === 'number' && Math.abs(matched - shares) <= 1e-6
      const originalSize = Number(state.order?.original_size)
      const originalShares = originalSize >= 1_000_000 ? originalSize / 1_000_000 : originalSize
      const fill = !confirmed ? 'pending' : shares === 0 ? 'zero'
        : Number.isFinite(originalShares) && shares >= originalShares - 1e-6 ? 'full' : 'partial'
      const details = { ...context, fill, platformStatus: state.status, filledShares: shares, orderMatchedShares: matched,
        averageFillPrice: evidence.averageFillPrice, notionalUsd: shares * (evidence.averageFillPrice ?? 0),
        feeUsd: null, allInSpendUsd: null }
      if (confirmed) journal.update(claim.key, 'closed', orderId, details)
      log('order_reconciled', details)
    } catch (error) {
      log('reconcile_failed', { ...context, ...errorFields(error) })
    }
  }
}
