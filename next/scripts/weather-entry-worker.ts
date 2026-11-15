import { displayCandidate, isNearThreshold } from '../weather-entry/display-candidate'
import { PriceHistoryCache, type HistoryFloorEvidence } from '../weather-entry/price-history'
import { assessStreamTimestamp } from '../weather-entry/stream-time'
import { randomUUID } from 'node:crypto'
import { readWeatherEntryConfig } from '../weather-entry/config'
import { candidates, getAsk, getEvents, parseMarket, sameBuckets } from '../weather-entry/markets'
import { cities, FLOOR, MarketWatch, type Signal } from '../weather-entry/strategy'
import { errorFields, handleSignal, reconcile, WARM_TIMEOUT_MS } from '../weather-entry/execution'
import { warmPolymarketBuyExecution } from '../services/polymarket/fak-order-client'
import { OrderJournal } from '../weather-entry/journal'
import type { DecisionProgress, WorkerStatus } from '../weather-entry/status-types'

const runId = randomUUID()
let journal: OrderJournal | undefined
const log = (event: string, fields: Record<string, unknown> = {}) => {
  const at = new Date().toISOString()
  console.log(JSON.stringify({ at, service: 'weather-entry', runId, mode: 'live', event, ...fields }))
  journal?.recordEvent(at, runId, event, fields)
}

async function main() {
  const { maxSpendUsd, maxPrice, maxSpreadCents, invalid } = readWeatherEntryConfig()
  if (invalid.length) {
    log('invalid_config', { invalid })
    process.exitCode = 1
    return
  }
  const liveJournal = new OrderJournal()
  journal = liveJournal
  const settings = { journal: liveJournal, maxSpendUsd, maxPrice, maxSpreadCents }
  const watches = new Map<string, MarketWatch>()
  const assetWatches = new Map<string, MarketWatch>()
  const subscribed = new Set<string>()
  const snapshots = new Set<string>()
  const sourceTimes = new Map<string, { time: number; ask: number | null }>()
  const timestampRejects: Record<string, number> = {}
  const timestampSamples: Record<string, { cityDay: string; ageMs: number | null; receivedAt: number }> = {}
  const flow = { acceptedUpdates: 0, ignoredOlderUpdates: 0, tokenGaps: 0, observedCrossings: 0 }
  const outcomes = new Map<string, string>()
  const decisions = new Map<string, DecisionProgress>()
  const retryQuotes = new Map<string, { token: string; cap: number; expiresAt: number; nextCheckAt: number }>()
  const decisionEvents = new Set(['recovery_evaluated', 'first_touch', 'pre_submit_read_retry', 'pre_submit', 'execution_skipped', 'order_claim',
    'order_queued', 'order_acknowledged', 'order_not_sent', 'order_result_unknown', 'order_reconciled',
    'reconcile_failed', 'reconcile_manual_review'])
  function logDecision(event: string, fields: Record<string, unknown> = {}) {
    log(event, fields)
    if (!decisionEvents.has(event)) return
    const key = typeof fields.cityDay === 'string' ? fields.cityDay : `${fields.cityId}:${fields.day}`
    const watch = watches.get(key)
    if (!watch) return
    if (event === 'order_claim') watch.consumed = true
    if (fields.retryablePreSubmit === true && typeof fields.token === 'string' && typeof fields.comparisonMaxPrice === 'number') {
      const now = Date.now()
      retryQuotes.set(key, { token: fields.token, cap: fields.comparisonMaxPrice, expiresAt: now + 5 * 60_000,
        nextCheckAt: typeof fields.retryNotBefore === 'number' ? fields.retryNotBefore : now })
    } else if (fields.reason === 'pre_submit_retry' || event === 'order_claim') {
      retryQuotes.delete(key)
    }
    const reason = fields.reason ?? fields.errorCategory ?? fields.fill ?? fields.platformStatus
    decisions.set(key, { event, at: new Date().toISOString(), reason: typeof reason === 'string' ? reason : null,
      bucket: typeof fields.bucket === 'string' ? fields.bucket : decisions.get(key)?.bucket ?? null,
      latestBelowFloor: reason === 'history_below_floor'
        ? (fields.historyFloorEvidence as HistoryFloorEvidence | undefined)?.below.at(-1)
        : undefined })
  }
  const inFlight = new Set<string>()
  const history = new PriceHistoryCache()
  let refreshingHistory = false
  const historyPrefetch = { loaded: 0, failed: 0 }
  let socket: WebSocket | undefined
  let lastMessage = 0
  let lastActualMessage: number | null = null
  let generation = 0
  let stopping = false
  let refreshing = false
  let reconciling = false
  let restoringQuotes = false
  let restoreCursor = 0
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let lastRefresh: number | null = null
  let warmingInBackground = false
  const backgroundWarmAt = new Map<string, number>()
  const reasonCounts: Record<string, number> = {}

  function publish(phase: WorkerStatus['phase'] = 'running') {
    const now = Date.now()
    const markets = Array.from(watches.values()).map(watch => {
      const quotes = watch.market.buckets.flatMap(bucket => {
        const ask = watch.currentAsk(bucket.token, now)
        return ask === null ? [] : [{ label: bucket.label, ask }]
      }).sort((a, b) => b.ask - a.ask)
      const bucketProgress = watch.progress(now, (token, at) => history.window(token, at, now, FLOOR))
      return { key: watch.market.key, cityId: watch.market.city.id, day: watch.market.day,
        slug: watch.market.slug, threshold: watch.market.city.threshold, accepting: watch.market.accepting,
        openingVerified: watch.openingVerified, outcome: outcomes.get(watch.market.key) ?? null,
        bucketCount: watch.market.buckets.length, quotedCount: quotes.length,
        consumed: watch.consumed, closest: displayCandidate(bucketProgress, watch.market.city.threshold, now), decision: decisions.get(watch.market.key), bucketProgress,
        leadingBucket: quotes[0]?.label ?? null, leadingAsk: quotes[0]?.ask ?? null }
    })
    liveJournal.writeStatus({ runId, phase, historySource: 'prices-history', connected: phase !== 'stopped' && socket?.readyState === WebSocket.OPEN,
      lastMessageAt: lastActualMessage, lastDiscoveryAt: lastRefresh,
      subscribedAssets: subscribed.size, inFlight: inFlight.size, maxPrice, maxSpendUsd, markets })
  }

  function syncSubscriptions() {
    assetWatches.clear()
    for (const watch of Array.from(watches.values())) for (const bucket of watch.market.buckets) assetWatches.set(bucket.token, watch)
    history.prune(assetWatches)
    if (socket?.readyState !== WebSocket.OPEN) return
    const added = Array.from(assetWatches.keys()).filter(token => !subscribed.has(token))
    const removed = Array.from(subscribed).filter(token => !assetWatches.has(token))
    if (added.length) {
      socket.send(JSON.stringify({ assets_ids: added, ...(subscribed.size ? { operation: 'subscribe' } : { type: 'market' }),
        custom_feature_enabled: true }))
      added.forEach(token => subscribed.add(token))
    }
    if (removed.length) {
      socket.send(JSON.stringify({ assets_ids: removed, operation: 'unsubscribe' }))
      removed.forEach(token => { subscribed.delete(token); snapshots.delete(token); sourceTimes.delete(token) })
    }
    if (added.length || removed.length) log('subscriptions_changed', { added: added.length, removed: removed.length, assets: subscribed.size })
  }

  async function refresh() {
    if (refreshing || stopping) return
    refreshing = true
    const started = Date.now()
    const scannedGeneration = generation
    const preopenCandidates = new Set(Array.from(watches.values()).filter(watch =>
      watch.market.buckets.every(bucket => snapshots.has(bucket.token))))
    let errors = 0, discovered = 0
    try {
      const targets = candidates()
      const valid = new Set(targets.map(target => target.key))
      for (const [key, watch] of Array.from(watches)) {
        if (valid.has(key)) continue
        summarize(watch, 'discovery_window_ended')
        watches.delete(key)
        retryQuotes.delete(key)
        outcomes.delete(key)
        decisions.delete(key)
      }
      for (let index = 0; index < targets.length; index += 24) {
        if (stopping) break
        const chunk = targets.slice(index, index + 24)
        try {
          const events = await getEvents(chunk.map(target => target.slug))
          for (const target of chunk) {
            const event = events.find(item => item.slug === target.slug)
            if (!event) continue
            try {
              const market = parseMarket(target, event)
              const previous = watches.get(target.key)
              if (!market) {
                if (previous) {
                  summarize(previous, 'market_closed')
                  previous.consumed = true
                  previous.market.accepting = false
                  previous.gap()
                }
                continue
              }
              discovered++
              if (!previous) {
                const watch = new MarketWatch(market)
                watch.consumed = liveJournal.hasClaim(target.key)
                watches.set(target.key, watch)
                const now = Date.now()
                const retry = liveJournal.findPreSubmitRetry(target.key, now)
                if (retry) retryQuotes.set(target.key, { token: retry.token, cap: retry.cap,
                  expiresAt: Date.parse(retry.at) + 5 * 60_000, nextCheckAt: retry.notBefore ?? now })
                log('market_discovered', { cityId: target.city.id, day: target.day, slug: target.slug,
                  buckets: market.buckets.length, preopen: market.preopen, accepting: market.accepting })
              } else if (!sameBuckets(previous.market, market)) {
                previous.consumed = true
                previous.gap()
                log('market_blocked', { cityDay: target.key, reason: 'bucket_identity_changed' })
              } else {
                if (previous.market.accepting && market.preopen) previous.consumed = true
                previous.market = market
                if (preopenCandidates.has(previous) && scannedGeneration === generation && socket?.readyState === WebSocket.OPEN) {
                  const wasVerified = previous.openingVerified
                  previous.observePreopen()
                  if (!wasVerified && previous.openingVerified) log('opening_watch_armed', { cityDay: target.key })
                }
              }
            } catch (error) {
              errors++
              const previous = watches.get(target.key)
              if (previous) { previous.consumed = true; previous.gap() }
              log('market_invalid', { cityDay: target.key, ...errorFields(error) })
            }
          }
          syncSubscriptions()
        } catch (error) {
          errors++
          log('discovery_failed', { batch: index / 24, cityDays: chunk.map(item => item.key), ...errorFields(error) })
        }
      }
      if (errors === 0) lastRefresh = Date.now()
      const foundCities = new Set(Array.from(watches.values()).map(watch => watch.market.city.id))
      log('discovery_complete', { requested: targets.length, discovered, errors, elapsedMs: Date.now() - started,
        missingCityIds: cities.filter(city => !foundCities.has(city.id)).map(city => city.id) })
    } finally { refreshing = false }
  }

  function summarize(watch: MarketWatch, reason: string) {
    const key = watch.market.key
    if (outcomes.get(key) === 'summarized') return
    log('city_day_summary', { cityDay: key, cityId: watch.market.city.id, day: watch.market.day,
      slug: watch.market.slug, reason, signalOutcome: outcomes.get(key) ??
        (watch.openingVerified ? 'no_first_touch' : 'opening_or_stream_coverage_unverified') })
    outcomes.set(key, 'summarized')
  }

  function markGap(reason: string) {
    generation++
    snapshots.clear()
    sourceTimes.clear()
    for (const watch of Array.from(watches.values())) watch.gap(reason)
    log('market_stream_gap', { reason, markets: watches.size })
  }

  async function restoreMissingQuotes() {
    if (restoringQuotes || stopping || socket?.readyState !== WebSocket.OPEN) return
    restoringQuotes = true
    try {
      const watched = Array.from(assetWatches).filter(([, watch]) => !watch.consumed && watch.market.accepting)
      if (!watched.length) return
      const scanGeneration = generation
      const batch: typeof watched = []
      const now = Date.now()
      for (let i = 0; i < watched.length && batch.length < 4; i++) {
        const target = watched[restoreCursor++ % watched.length]
        if (target[1].currentAsk(target[0], now) === null) batch.push(target)
      }
      let restored = 0, failed = 0
      await Promise.all(batch.map(async ([token, watch]) => {
        const revision = watch.tokenRevision(token)
        let book
        try { book = await getAsk(token, 2_000) }
        catch { failed++; return }
        const receivedAt = Date.now()
        if (stopping || generation !== scanGeneration || watch.tokenRevision(token) !== revision ||
          assetWatches.get(token) !== watch || socket?.readyState !== WebSocket.OPEN) return
        const age = receivedAt - book.at
        if (!book.best || !Number.isFinite(age) || age < -1_000 || age > 3_000 ||
          (sourceTimes.get(token)?.time ?? 0) > book.at) return
        if (watch.seedQuote(token, book.best.price, receivedAt)) {
          sourceTimes.set(token, { time: book.at, ask: book.best.price })
          snapshots.add(token)
          restored++
        }
      }))
      if (restored || failed) log('quote_recovery', { attempted: batch.length, restored, failed })
    } finally { restoringQuotes = false }
  }

  function historicalRecoverySignal(watch: MarketWatch, now: number): Signal | undefined {
    const market = watch.market
    const key = market.key
    const finalized = watch.consumed || liveJournal.hasFinalSignal(key)
    const after = finalized ? undefined : liveJournal.lastAmbiguousCrossAt(key)
    const candidates = market.buckets.flatMap(bucket => {
      const cross = finalized ? null : history.crossing(bucket.token, market.city.threshold, now, after)
      const priceWait = liveJournal.findPriceWait(key, bucket.token)
      if (priceWait) {
        const ask = watch.currentAsk(bucket.token, now)
        if (priceWait.conditionId !== bucket.conditionId || socket?.readyState !== WebSocket.OPEN ||
            ask === null || ask < market.city.threshold || ask >= settings.maxPrice) return []
      }
      const prior = priceWait ?? liveJournal.findBudgetBlockedSignal(key, bucket.token, settings.maxSpendUsd) ??
        liveJournal.findLegacyBlockedSignal(key, bucket.token)
      // A documented pre-submit rejection proves the prior live trigger.
      // Without it, require a recent below-to-above pair from price history.
      const recovery: Signal['recovery'] = prior
        ? { source: 'confirmed_not_sent', evidenceAt: Date.parse(prior.at) }
        : cross ? { source: 'historical_cross', evidenceAt: cross.at,
          previousPrice: cross.previousPrice, price: cross.price } : undefined
      if (!recovery) return []
      const historyAt = prior ? now : recovery.evidenceAt
      const window = history.window(bucket.token, historyAt, now)
      if (window.samples !== 60 || window.minimum === null || window.minimum < FLOOR) return []
      return [{ bucket, recovery, historyAt, window }]
    })
    if (candidates.length !== 1) return
    const { bucket, recovery, historyAt, window } = candidates[0]
    return {
      market, bucket, recovery, at: now, historyAt, historyFetchedAt: window.fetchedAt,
      newestHistoryAt: window.newestAt, samples: window.samples, minimum: window.minimum,
      openingVerified: watch.openingVerified, reason: 'qualified',
    }
  }

  async function recoverFromHistory(watch: MarketWatch, refreshForRetry = false) {
    const market = watch.market
    const key = market.key
    const now = Date.now()
    if (stopping || watches.get(key) !== watch || !market.accepting || inFlight.has(key) || !liveJournal.canRecover(key, now)) return
    const retry = liveJournal.findPreSubmitRetry(key, now)
    const waiting = watch.waitingCross
    if ((retry || waiting) && socket?.readyState !== WebSocket.OPEN) return
    let signal: Signal | undefined
    if (retry) {
      if (retry.notBefore !== null && now < retry.notBefore) return
      const bucket = market.buckets.find(bucket => bucket.token === retry.token && bucket.conditionId === retry.conditionId)
      const cap = settings.maxPrice
      const ask = watch.currentAsk(retry.token, now)
      if (!bucket || ask === null || ask < market.city.threshold || ask >= cap) return
      const window = history.window(bucket.token, now, now)
      const original = retry.historyAt === null ? window : history.window(bucket.token, retry.historyAt, now)
      if (window.samples !== 60 || original.samples !== 60) {
        if (!refreshForRetry || !history.shouldRefresh(bucket.token, now)) return
        try { await history.refresh(bucket.token) }
        catch (error) {
          log('price_history_failed', { cityDay: key, bucket: bucket.label, stage: 'pre_submit_retry', ...errorFields(error) })
          return
        }
        return recoverFromHistory(watch)
      }
      if (window.minimum === null || original.minimum === null || window.minimum < FLOOR || original.minimum < FLOOR) return
      signal = { market, bucket, at: now, historyAt: now, historyFetchedAt: window.fetchedAt,
        newestHistoryAt: window.newestAt, samples: window.samples, minimum: window.minimum,
        openingVerified: watch.openingVerified, reason: 'qualified',
        recovery: { source: 'pre_submit_retry', evidenceAt: Date.parse(retry.at), maxPrice: retry.cap } }
    } else {
      signal = waiting ? watch.qualifyWaiting(history.window(waiting.bucket.token, now, now), now) : historicalRecoverySignal(watch, now)
    }
    if (!signal?.bucket || !signal.recovery) return
    const { bucket, recovery } = signal
    const revision = watch.revision
    const tokenRevision = watch.tokenRevision(bucket.token)
    inFlight.add(key)
    try {
      logDecision('recovery_evaluated', { cityDay: key, bucket: bucket.label, token: bucket.token, recovery, reason: recovery.source,
        historySamples: signal.samples, historyMinimum: signal.minimum })
      await handleSignal(signal, settings, (cap, bookAt) => {
        if (stopping || watches.get(key) !== watch || !sameBuckets(watch.market, market) || !watch.market.accepting) return 'market_stream_changed'
        if ((waiting || retry) && (socket?.readyState !== WebSocket.OPEN ||
          watch.revision !== revision || watch.tokenRevision(bucket.token) !== tokenRevision)) return 'market_stream_changed'
        const streamed = sourceTimes.get(bucket.token)
        if (!streamed || streamed.time <= bookAt) return
        if (streamed.ask === null) return 'stream_ask_missing'
        if (streamed.ask < market.city.threshold) return 'stream_ask_below_threshold'
        if (streamed.ask > cap) return 'stream_ask_above_cap'
      }, logDecision)
    } finally { inFlight.delete(key) }
  }

  function launchRecovery(watch: MarketWatch, refreshForRetry = false) {
    void recoverFromHistory(watch, refreshForRetry).catch(error => {
      log('execution_worker_failure', { cityDay: watch.market.key, ...errorFields(error) })
      stop('execution_worker_failure', 1)
    })
  }

  async function prefetchHistory() {
    if (stopping || refreshingHistory) return
    refreshingHistory = true
    try {
      const now = Date.now()
      const candidates = Array.from(assetWatches).flatMap(([token, watch]) => {
        if (!watch.market.accepting || !history.shouldRefresh(token, now) ||
          (watch.consumed && !liveJournal.canRecover(watch.market.key))) return []
        if (watch.waitingCross?.bucket.token === token) return [{ token, watch, distance: 0 }]
        const ask = watch.currentAsk(token, now) ?? watch.recentSeenAsk(token, now) ??
          watch.market.buckets.find(bucket => bucket.token === token)?.indicativePrice ?? null
        const distance = ask === null ? Infinity : watch.market.city.threshold - ask
        return ask !== null && isNearThreshold(ask, watch.market.city.threshold) ? [{ token, watch, distance: Math.abs(distance) }] : []
      }).sort((a, b) => history.lastAttempt(a.token) - history.lastAttempt(b.token) || a.distance - b.distance)
      const batch = candidates.slice(0, 4)
      const refreshed = new Set<MarketWatch>()
      if (!warmingInBackground && !inFlight.size) {
        for (const [id, at] of Array.from(backgroundWarmAt)) if (now - at >= 60_000) backgroundWarmAt.delete(id)
        const bucket = batch.filter(({ watch }) => !watch.consumed)
          .map(({ token, watch }) => watch.market.buckets.find(bucket => bucket.token === token))
          .find(bucket => bucket && !backgroundWarmAt.has(bucket.conditionId))
        if (bucket) {
          warmingInBackground = true
          backgroundWarmAt.set(bucket.conditionId, now)
          void warmPolymarketBuyExecution({ conditionId: bucket.conditionId }, WARM_TIMEOUT_MS)
            .catch(error => log('background_warm_failed', { conditionId: bucket.conditionId, ...errorFields(error) }))
            .finally(() => { warmingInBackground = false })
        }
      }
      await Promise.all(batch.map(async ({ token, watch }) => {
        try { await history.refresh(token); historyPrefetch.loaded++; refreshed.add(watch) }
        catch { historyPrefetch.failed++ }
      }))
      for (const watch of Array.from(refreshed)) launchRecovery(watch)
    } finally { refreshingHistory = false }
  }

  function apply(raw: unknown) {
    if (typeof raw !== 'string') throw new Error('invalid_stream_message')
    if (raw === 'PONG') return
    const value = JSON.parse(raw)
    const messages = Array.isArray(value) ? value : [value]
    const changes = new Map<MarketWatch, Map<string, number | null>>()
    const rejectedTokens = new Set<string>()
    const now = Date.now()
    function update(token: string, value: unknown, timestamp: unknown, snapshot: boolean) {
      const watch = assetWatches.get(token)
      if (!watch) return
      if (rejectedTokens.has(token)) return
      const ask = value == null ? 0 : Number(value)
      if (!Number.isFinite(ask) || ask < 0 || ask > 1) throw new Error('invalid_stream_ask')
      const previous = sourceTimes.get(token)
      if (previous && previous.time === Number(timestamp) && previous.ask === (ask || null)) return
      const timing = assessStreamTimestamp(timestamp, now, snapshot, previous?.time)
      if (timing.action !== 'accept') {
        const category = (snapshot ? 'book' : 'price_change') + ':' + timing.reason
        timestampRejects[category] = (timestampRejects[category] ?? 0) + 1
        if (now - (timestampSamples[category]?.receivedAt ?? 0) >= 1_000) {
          timestampSamples[category] = { cityDay: watch.market.key, ageMs: timing.ageMs, receivedAt: now }
        }
        if (timestampRejects[category] === 1) log('stream_timestamp_rejected', {
          cityDay: watch.market.key, token, category, action: timing.action, ageMs: timing.ageMs,
          timestamp: typeof timestamp === 'number' || (typeof timestamp === 'string' && /^\d{1,20}$/.test(timestamp)) ? timestamp : null,
          receivedAt: now,
        })
        if (timing.action === 'market_gap') {
          flow.tokenGaps++
          watch.invalidateToken(token, timing.reason)
          changes.get(watch)?.delete(token)
          rejectedTokens.add(token)
        } else if (timing.action === 'ignore_snapshot') snapshots.add(token)
        else flow.ignoredOlderUpdates++
        return
      }
      if (snapshot) snapshots.add(token)
      // A valid price_change contains the complete best ask for this asset.
      // If this is our first quote, the watch seeds it without firing a cross.
      if (!snapshot && !subscribed.has(token)) return
      const panel = changes.get(watch) ?? new Map()
      // Multiple price transitions for the same token in one frame cannot
      // be collapsed without possibly losing its first crossing.
      if (panel.has(token) && panel.get(token) !== (ask || null)) {
        watch.invalidateToken(token, 'ambiguous_stream_batch')
        panel.delete(token)
        rejectedTokens.add(token)
        flow.tokenGaps++
        return
      }
      sourceTimes.set(token, { time: timing.time, ask: ask || null })
      flow.acceptedUpdates++
      panel.set(token, ask || null)
      changes.set(watch, panel)
    }
    for (const message of messages) {
      if (message.event_type === 'book' && assetWatches.has(message.asset_id)) {
        if (!Array.isArray(message.asks)) throw new Error('invalid_stream_book')
        const prices = message.asks.filter((level: { size: string }) => Number(level.size) > 0)
          .map((level: { price: string }) => Number(level.price))
        update(message.asset_id, prices.length ? Math.min(...prices) : null, message.timestamp, true)
      } else if (message.event_type === 'price_change') {
        for (const change of message.price_changes) {
          if (assetWatches.has(change.asset_id) && change.best_ask === undefined) throw new Error('missing_stream_best_ask')
          update(change.asset_id, change.best_ask, message.timestamp, false)
        }
      } else if (message.event_type === 'market_resolved') {
        for (const token of message.assets_ids ?? []) {
          const watch = assetWatches.get(token)
          if (watch) {
            summarize(watch, 'market_resolved')
            watch.consumed = true
            watch.market.accepting = false
            watch.gap()
          }
        }
      }
    }
    for (const [watch, panel] of Array.from(changes)) {
      const key = watch.market.key
      const crossing = watch.update(panel, now, !inFlight.has(key))
      if (!crossing) {
        const priceWait = liveJournal.findPriceWait(key)
        if (priceWait) {
          const ask = watch.currentAsk(priceWait.token, now)
          if (ask !== null && ask >= watch.market.city.threshold && ask < settings.maxPrice) {
            launchRecovery(watch)
          }
        }
        const retry = retryQuotes.get(key)
        if (!retry) continue
        if (now > retry.expiresAt) { retryQuotes.delete(key); continue }
        const ask = panel.get(retry.token)
        if (now >= retry.nextCheckAt && !inFlight.has(key) && ask != null &&
          ask >= watch.market.city.threshold && ask <= Math.min(retry.cap, settings.maxPrice)) {
          retry.nextCheckAt = now + 1_000
          launchRecovery(watch, true)
        }
        continue
      }
      const signalGeneration = generation
      const marketRevision = watch.revision
      const token = crossing.bucket?.token
      const tokenRevision = token ? watch.tokenRevision(token) : null
      const historyAt = token ? Math.min(now, sourceTimes.get(token)?.time ?? now) : now
      const continuous = () => !stopping && generation === signalGeneration && watch.revision === marketRevision &&
        socket?.readyState === WebSocket.OPEN && watches.get(key) === watch &&
        sameBuckets(watch.market, crossing.market) && outcomes.get(key) !== 'summarized' &&
        (!token || watch.tokenRevision(token) === tokenRevision)
      inFlight.add(key)
      flow.observedCrossings++
      log('cross_detected', { cityDay: key, bucket: crossing.bucket?.label, previousAsk: crossing.previousAsk,
        triggerAsk: crossing.ask, sourceAgeMs: now - historyAt, ambiguous: Boolean(crossing.crossedTokens) })
      void (async () => {
        let signal = crossing
        let historyReadMs = 0
        let historyCacheHit = false
        if (token && crossing.reason === 'history_pending') {
          let evidence = history.window(token, historyAt, Date.now(), FLOOR)
          historyCacheHit = evidence.samples === 60
          if (!historyCacheHit) {
            const startedAt = Date.now()
            outcomes.set(key, 'history_pending')
            try {
              await history.refresh(token)
              evidence = history.window(token, historyAt, Date.now(), FLOOR)
            } catch (error) {
              log('price_history_failed', { cityDay: key, bucket: crossing.bucket?.label, ...errorFields(error) })
            }
            historyReadMs = Date.now() - startedAt
          }
          if (!continuous()) {
            logDecision('execution_skipped', { cityDay: key, bucket: crossing.bucket?.label,
              token, conditionId: crossing.bucket?.conditionId, stage: 'price_history', historyReadMs, reason: 'market_stream_changed',
              retryablePreSubmit: (evidence.minimum === null || evidence.minimum >= FLOOR) && crossing.ask !== undefined && crossing.ask < 1,
              retryHistoryAt: historyAt,
              comparisonMaxPrice: Math.min(crossing.ask ?? settings.maxPrice, settings.maxPrice) })
            return
          }
          signal = watch.qualify(crossing, evidence, historyAt)
        }
        reasonCounts[signal.reason] = (reasonCounts[signal.reason] ?? 0) + 1
        outcomes.set(key, signal.reason)
        await handleSignal(signal, settings, maxPrice => {
          if (!token || !continuous()) return 'market_stream_changed'
          const ask = watch.currentAsk(token, Date.now())
          if (ask === null) return 'stream_ask_missing'
          if (ask > maxPrice) return 'stream_ask_above_cap'
        }, (event, fields) => logDecision(event, event === 'first_touch' ? { ...fields, historyReadMs, historyCacheHit } : fields))
      })().catch(error => {
        log('execution_worker_failure', { cityDay: key, ...errorFields(error) })
        stop('execution_worker_failure', 1)
      }).finally(() => inFlight.delete(key))
    }
  }

  function connect() {
    if (stopping) return
    const connection = new WebSocket('wss://ws-subscriptions-clob.polymarket.com/ws/market')
    socket = connection
    lastMessage = Date.now()
    connection.addEventListener('open', () => {
      lastMessage = Date.now()
      log('market_stream_connected')
      syncSubscriptions()
    })
    connection.addEventListener('message', message => {
      if (socket !== connection || stopping) return
      const now = Date.now()
      if (now - lastMessage > 25_000) {
        markGap('stream_silent')
        connection.close()
        return
      }
      lastMessage = now
      lastActualMessage = now
      try { apply(message.data) } catch (error) {
        log('stream_message_invalid', { reason: error instanceof Error && /^\w+$/.test(error.message) ? error.message : 'decode_failed' })
        markGap('invalid_frame')
        connection.close()
      }
    })
    connection.addEventListener('error', () => log('market_stream_error'))
    connection.addEventListener('close', event => {
      if (socket !== connection) return
      subscribed.clear()
      markGap(`socket_closed_${event.code}`)
      if (!stopping) reconnect = setTimeout(connect, 3_000)
    })
  }

  const timers = [
    setInterval(() => void prefetchHistory().catch(error => log('price_history_prefetch_failed', errorFields(error))), 10_000),
    setInterval(() => void restoreMissingQuotes().catch(error => log('quote_recovery_failed', errorFields(error))), 15_000),
    setInterval(() => {
      try { publish() } catch {
        console.error(JSON.stringify({ runId, event: 'status_write_failed' }))
        process.exit(1)
      }
    }, 5_000),
    setInterval(() => void refresh().catch(error => log('discovery_worker_failed', errorFields(error))), 60_000),
    setInterval(() => {
      if (!socket) return
      if (Date.now() - lastMessage > 25_000) {
        markGap('heartbeat_timeout')
        socket.close()
      } else if (socket.readyState === WebSocket.OPEN && subscribed.size) socket.send('PING')
      else if (socket.readyState === WebSocket.OPEN) lastMessage = Date.now()
    }, 8_000),
    setInterval(() => {
      liveJournal.pruneEvents()
      log('heartbeat', { markets: watches.size, assets: subscribed.size, inFlight: inFlight.size,
        connected: socket?.readyState === WebSocket.OPEN, lastMessageAgeMs: Date.now() - lastMessage, lastRefresh,
        observedPreopen: Array.from(watches.values()).filter(watch => watch.openingVerified).length, reasonCounts, timestampRejects, timestampSamples, flow, historyPrefetch })
    }, 60_000),
    setInterval(() => {
      if (reconciling || stopping) return
      reconciling = true
      void reconcile(liveJournal, logDecision, inFlight).catch(error => log('reconcile_worker_failed', errorFields(error)))
        .finally(() => { reconciling = false })
    }, 30_000),
  ]

  function stop(reason: string, exitCode = 0) {
    if (stopping) return
    stopping = true
    publish('stopped')
    log('worker_stopping', { reason, inFlight: inFlight.size })
    timers.forEach(clearInterval)
    clearTimeout(reconnect)
    socket?.close()
    // Any claim already written survives a forced stop and is never resubmitted.
    setTimeout(() => process.exit(exitCode), 2_000)
  }

  process.once('SIGINT', () => stop('SIGINT'))
  process.once('SIGTERM', () => stop('SIGTERM'))
  publish('starting')
  log('worker_started', { cityIds: cities.map(city => city.id), maxSpendUsd, maxPrice, maxSpreadCents, historySource: 'prices-history',
    nodeVersion: process.version })
  connect()
  await refresh()
}

void main().catch(error => {
  try { log('startup_failed', errorFields(error)) } catch { console.error(JSON.stringify({ runId, event: 'startup_log_failed' })) }
  process.exit(1)
})
