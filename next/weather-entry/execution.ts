import {
  auditPolymarketOrder, auditPolymarketToken, placePolymarketFakOrder, reconcilePolymarketOrder, warmPolymarketBuyExecution,
} from '../services/polymarket/fak-order-client'
import { orderRecoveryEvidence, type OrderRecoveryAudit } from '../services/polymarket/order-recovery'
import { getAsk, getEvents, parseMarket, sameBuckets } from './markets'
import { SIGNAL_LIFETIME_MS, type Signal } from './strategy'
import type { OrderJournal } from './journal'

export type Logger = (event: string, fields?: Record<string, unknown>) => void
type Settings = { maxSpendUsd: number; maxPrice: number; maxSpreadCents: number; budget: number; journal: OrderJournal }

const MAX_READ_MS = 1_750
const MIN_RETRY_MS = 250
const MAX_BOOK_AGE_MS = 3_000

function freshBookAge(ageMs: number) {
  return ageMs >= -1_000 && ageMs <= MAX_BOOK_AGE_MS
}

const knownErrors = new Set([
  'price_history_http_error', 'invalid_price_history', 'conflicting_price_history', 'gamma_http_error', 'book_http_error', 'invalid_gamma_response', 'invalid_book_identity', 'invalid_bucket_identity',
  'invalid_bucket_set', 'missing_order_id', 'invalid_mode', 'signal_expired', 'execution_timeout', 'market_stream_changed',
])

export function errorFields(error: unknown) {
  const value = error as { name?: unknown; message?: unknown; status?: unknown; code?: unknown }
  const message = typeof value?.message === 'string' ? value.message : ''
  const category = knownErrors.has(message) ? message
    : message.startsWith('manual_trading_control:') ? 'manual_trading_block'
    : message.includes('has not warmed') ? 'execution_not_warmed'
    : message.includes('window ended') ? 'signal_expired'
    : /\benv(?:ironment)?\b.*(?:required|missing)|\bmissing\b.*\bPOLYMARKET_/i.test(message) ? 'execution_config_missing'
    : value?.name === 'TimeoutError' ? 'network_timeout'
    : 'request_failed'
  return { errorCategory: category, errorName: typeof value?.name === 'string' && /^[\w]{1,40}$/.test(value.name) ? value.name : undefined,
    httpStatus: typeof value?.status === 'number' ? value.status : undefined,
    errorCode: typeof value?.code === 'string' && /^[A-Z0-9_-]{1,40}$/.test(value.code) ? value.code : undefined }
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
export async function readBeforeDeadline<T>(
  request: (timeoutMs: number) => Promise<T>, deadline: number, onRetry: (error: unknown) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error('signal_expired')
    try {
      return await request(Math.min(MAX_READ_MS, remaining))
    } catch (error) {
      const { httpStatus, errorName } = errorFields(error)
      const transient = httpStatus === 408 || httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500) ||
        errorName === 'TimeoutError' || (error instanceof TypeError && error.message === 'fetch failed')
      if (!transient || attempt >= 2 || deadline - Date.now() < MIN_RETRY_MS) throw error
      onRetry(error)
    }
  }
}

export async function refreshStaleBook<T extends { at: number }>(
  book: T, deadline: number, request: (timeoutMs: number) => Promise<T>, onRefresh: (ageMs: number) => void,
): Promise<T> {
  const now = Date.now()
  const ageMs = now - book.at
  const remaining = deadline - now
  if (freshBookAge(ageMs) || remaining < MIN_RETRY_MS) return book
  onRefresh(ageMs)
  return request(Math.min(MAX_READ_MS, remaining))
}

export async function handleSignal(signal: Signal, settings: Settings, stillCurrent: (maxPrice: number, bookAt?: number) => boolean, log: Logger) {
  const { market, bucket, ask } = signal
  const { maxSpendUsd } = settings
  const signalId = `weather-floor65:${market.key}`
  const context = { signalId, cityId: market.city.id, city: market.city.nameCn, day: market.day, slug: market.slug,
    token: bucket?.token, bucket: bucket?.label, conditionId: bucket?.conditionId }
  const event = (name: string, fields?: Record<string, unknown>) => log(name, { ...context, ...fields })
  event('first_touch', { triggerAt: new Date(signal.at).toISOString(), threshold: market.city.threshold,
    previousAsk: signal.previousAsk, triggerAsk: ask, historySamples: signal.samples, historyMinimum: signal.minimum,
    historySource: 'prices-history', recovery: signal.recovery, historyAt: signal.historyAt,
    historyFetchedAt: signal.historyFetchedAt, newestHistoryAt: signal.newestHistoryAt,
    openingVerified: signal.openingVerified, reason: signal.reason })
  if (!bucket || (ask === undefined && !signal.recovery) || signal.reason !== 'qualified') return
  const deadlineMs = signal.at + SIGNAL_LIFETIME_MS
  let maxPrice = Math.min(ask ?? settings.maxPrice, settings.maxPrice)
  let checkedBookAt: number | undefined
  const guard = () => {
    if (Date.now() >= deadlineMs) throw new Error('signal_expired')
    if (checkedBookAt !== undefined && !freshBookAge(Date.now() - checkedBookAt)) throw new Error('signal_expired')
    if (!stillCurrent(maxPrice, checkedBookAt)) throw new Error('market_stream_changed')
  }
  let stage = 'market_refresh'
  let claimed = false
  let guardPasses = 0
  let marketReadMs: number | undefined
  let warmStartedAt: number | undefined
  let executionWarmMs: number | undefined
  let dispatchAt: number | undefined
  let queuedAt: number | undefined
  let initialBookAgeMs: number | undefined
  let bookRefreshes = 0
  const marketReadStart = Date.now()
  let orderId: string | null = null
  try {
    let readRetries = 0
    const read = <T>(source: string, request: (timeoutMs: number) => Promise<T>) =>
      readBeforeDeadline(request, deadlineMs, error => {
        readRetries++
        event('pre_submit_read_retry', { source, ...errorFields(error) })
      })
    stage = 'execution_warm'
    const warmStart = Date.now()
    warmStartedAt = warmStart
    let gammaReadMs = 0
    const [events] = await Promise.all([
      read('gamma', timeout => getEvents([market.slug], timeout))
        .then(result => { gammaReadMs = Date.now() - marketReadStart; return result }),
      bounded(warmPolymarketBuyExecution({ conditionId: bucket.conditionId }), Math.max(1, deadlineMs - Date.now()))
        .then(() => { executionWarmMs = Date.now() - warmStart }),
    ])
    stage = 'final_book_read'
    const bookReadStart = Date.now()
    const requestBook = (timeout: number) => getAsk(bucket.token, timeout)
    const initialBook = await read('book', requestBook)
    const book = await refreshStaleBook(initialBook, deadlineMs, requestBook, ageMs => {
      initialBookAgeMs = ageMs
      bookRefreshes++
      event('pre_submit_read_retry', { source: 'book', reason: 'book_timestamp_stale', bookAgeMs: ageMs })
    })
    marketReadMs = gammaReadMs + Date.now() - bookReadStart
    checkedBookAt = book.at
    const latest = events.length === 1 && parseMarket(market, events[0])
    stage = 'pre_submit'
    if (Date.now() >= deadlineMs) throw new Error('signal_expired')
    const bookAgeMs = Date.now() - book.at
    const aboveCap = book.best && book.best.price > maxPrice
    if (book.best) maxPrice = Math.min(maxPrice, book.best.price)
    const spreadCents = book.best && book.bestBid !== null ? (book.best.price - book.bestBid) * 100 : null
    const decision = !latest || !sameBuckets(latest, market) || !latest.accepting ? 'market_not_accepting'
      : !book.best ? 'ask_missing'
      : !freshBookAge(bookAgeMs) ? 'book_timestamp_stale'
      : signal.recovery && book.best.price < market.city.threshold ? 'recovery_ask_below_threshold'
      : book.bestBid === null ? 'bid_missing'
      : book.bestBid <= .60 ? 'bid_at_or_below_60'
      : spreadCents! < 0 ? 'crossed_book'
      : spreadCents! > settings.maxSpreadCents + 1e-9 ? 'spread_above_cap'
      : aboveCap ? 'ask_above_cap'
      : !Number.isFinite(book.minSize) || book.minSize <= 0 || !Number.isFinite(book.tick) || book.tick <= 0 ? 'market_constraints_missing'
      : Math.abs(maxPrice / book.tick - Math.round(maxPrice / book.tick)) > 1e-7 ? 'invalid_price_tick'
      : maxSpendUsd / maxPrice < book.minSize ? 'budget_below_minimum_size'
      : 'ready'
    event('pre_submit', { reason: decision, readRetries, marketReadMs, executionWarmMs, signalAgeMs: Date.now() - signal.at, bestAsk: book.best?.price, bestAskShares: book.best?.size,
      bestBid: book.bestBid, spreadCents, maxSpreadCents: settings.maxSpreadCents,
      bookAgeMs, initialBookAgeMs, bookRefreshes, minOrderSize: book.minSize, tick: book.tick, maxPrice, maxSpendUsd,
      minimumNotionalAtCapUsd: book.minSize * maxPrice,
      estimatedTopLevelNotionalUsd: book.best && Math.min(maxSpendUsd, book.best.size * book.best.price) })
    if (decision !== 'ready') return
    guard()
    stage = 'durable_claim'
    const claim = settings.journal.claim(market.key, signalId, bucket.token, maxSpendUsd, settings.budget)
    event('order_claim', { reason: claim, pilotBudgetUsd: settings.budget })
    if (claim !== 'claimed') return
    claimed = true
    stage = 'submit'
    const queued = Date.now()
    queuedAt = queued
    event('order_queued', { maxPrice, maxSpendUsd, marketReadMs, executionWarmMs, signalAgeMs: queued - signal.at })
    const submission = placePolymarketFakOrder(
      { tokenId: bucket.token, amount: maxSpendUsd, maxSpend: maxSpendUsd, maxPrice },
      { deadlineMs: Math.min(deadlineMs, book.at + MAX_BOOK_AGE_MS), conditionId: bucket.conditionId, beforeSubmit: () => {
        guard()
        guardPasses++
        if (guardPasses === 2) dispatchAt = Date.now()
      } },
    ).then(result => {
      const response = result as { orderId?: string; status?: string }
      if (typeof response?.orderId !== 'string' || !response.orderId) throw new Error('missing_order_id')
      orderId = response.orderId
      settings.journal.update(market.key, 'acknowledged', orderId, { status: response.status })
      event('order_acknowledged', { orderId, platformStatus: response.status, elapsedMs: Date.now() - queued, queueWaitMs: dispatchAt === undefined ? null : dispatchAt - queued,
        signalAgeMs: Date.now() - signal.at })
    })
    await bounded(submission, 12_000)
  } catch (error) {
    const outcome = !claimed ? 'execution_skipped' : guardPasses < 2 ? 'order_not_sent' : 'order_result_unknown'
    const failedAt = Date.now()
    const details = { stage, orderId, signalAgeMs: failedAt - signal.at, initialBookAgeMs, bookRefreshes,
      marketReadMs: marketReadMs ?? failedAt - marketReadStart,
      executionWarmMs: executionWarmMs ?? (warmStartedAt === undefined ? undefined : failedAt - warmStartedAt),
      queueWaitMs: queuedAt === undefined ? null : (dispatchAt ?? failedAt) - queuedAt, ...errorFields(error) }
    event(outcome, details)
    if (claimed) settings.journal.update(market.key, outcome === 'order_not_sent' ? 'closed' : 'unknown', orderId, details)
  }
}

export async function reconcile(journal: OrderJournal, log: Logger, inFlight: ReadonlySet<string>) {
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
      const evidence = orderRecoveryEvidence(audit, orderId)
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
