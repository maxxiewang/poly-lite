import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import Database from 'better-sqlite3'
import { DiagnosticLog, DiagnosticChanges } from '../weather-entry/diagnostic-log'
import { getDatabasePath } from '../database/db'
import { execFileSync } from 'node:child_process'
import { requestBackoffUntil } from '../weather-entry/request-backoff'
import { entryContinuityReason } from '../weather-entry/execution-continuity'
import { TerminalConfirmation, readTerminalPanel } from '../weather-entry/terminal-market'
import { currentEntrySignal } from '../weather-entry/current-entry'
import { displayCandidate, isNearThreshold } from '../weather-entry/display-candidate'
import { PriceHistoryCache, type HistoryFloorEvidence } from '../weather-entry/price-history'
import { assessStreamTimestamp } from '../weather-entry/stream-time'
import { randomUUID } from 'node:crypto'
import { readWeatherEntryConfig } from '../weather-entry/config'
import { candidates, getAsk, getEvents, parseMarket, sameBuckets, isLocalMarketDay } from '../weather-entry/markets'
import { cities, FLOOR, MarketWatch } from '../weather-entry/strategy'
import { errorFields, handleSignal, reconcile } from '../weather-entry/execution'
import { OrderJournal } from '../weather-entry/journal'
import type { DecisionProgress, WorkerStatus } from '../weather-entry/status-types'

function codeVersion() {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], {timeout:1000,stdio:['ignore','pipe','ignore']}).toString().trim() } catch { return 'unknown' }
}
const runId = randomUUID()
const buildVersion = codeVersion()
let diagnostic: DiagnosticLog | undefined
const log = (event: string, fields: Record<string, unknown> = {}) => {
  if (diagnostic) diagnostic.write(runId, event, fields)
  else { try { console.error(JSON.stringify({at:new Date().toISOString(),runId,event,...fields})) } catch {} }
}

async function main() {
  const { maxSpendUsd, maxPrice, maxSpreadCents, invalid, sizing, ordersEnabled } = readWeatherEntryConfig()
  if (invalid.length) {
    log('invalid_config', { invalid })
    process.exitCode = 1
    return
  }
  const liveJournal = new OrderJournal()
  diagnostic = new DiagnosticLog(getDatabasePath())
  const diagnosticChanges = new DiagnosticChanges()
  const legacyPath = resolve(process.env.WEATHER_DSH_DIR || '../output/weather/dsh', 'entry-orders.sqlite')
  const legacy = ordersEnabled && existsSync(legacyPath)
    ? new Database(legacyPath, { readonly: true, fileMustExist: true }) : undefined
  const priorClaim = legacy?.prepare('SELECT 1 FROM weather_entry_claims WHERE key = ?')
  const hasClaim = (key: string) => liveJournal.hasClaim(key) || Boolean(priorClaim?.get(key))
  const settings = { liveSizing: ordersEnabled ? sizing : undefined, journal: liveJournal, maxSpendUsd, maxPrice, maxSpreadCents }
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
  const requestBackoff = new Map<string, number>()
  const decisionEvents = new Set(['first_touch', 'pre_submit_read_retry', 'pre_submit', 'execution_skipped', 'signal_detected'])
  function logDecision(event: string, fields: Record<string, unknown> = {}) {
    log(event, fields)
    if (!decisionEvents.has(event)) return
    const key = typeof fields.cityDay === 'string' ? fields.cityDay : `${fields.cityId}:${fields.day}`
    const watch = watches.get(key)
    if (!watch) return
    const retryAt = requestBackoffUntil(event, fields, Date.now())
    if (retryAt !== undefined) requestBackoff.set(key, retryAt)
    if (event === 'signal_detected') { watch.consumed = true; outcomes.set(key, event) }
    const reason = fields.reason ?? fields.errorCategory ?? fields.fill ?? fields.platformStatus
    decisions.set(key, { event, at: new Date().toISOString(), reason: typeof reason === 'string' ? reason : null,
      bucket: typeof fields.bucket === 'string' ? fields.bucket : decisions.get(key)?.bucket ?? null,
      latestBelowFloor: reason === 'history_below_floor'
        ? (fields.historyFloorEvidence as HistoryFloorEvidence | undefined)?.below.at(-1)
        : undefined })
  }
  const inFlight = new Set<string>()
  const pendingEvaluation = new Set<string>()
  const terminalConfirmation = new TerminalConfirmation()
  let checkingTerminal = false
  const bookChecks = new Map<string, {ask:number|null; bid:number|null; fetchedAt:number}>()
  let checkingBooks = false
  const history = new PriceHistoryCache()
  let refreshingHistory = false
  const historyPrefetch = { loaded: 0, failed: 0 }
  let socket: WebSocket | undefined
  let lastMessage = 0
  let lastActualMessage: number | null = null
  let generation = 0
  let stopping = false
  let refreshing = false
  let restoringQuotes = false
  let restoreCursor = 0
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let lastRefresh: number | null = null
  const reasonCounts: Record<string, number> = {}

  function publish(phase: WorkerStatus['phase'] = 'running') {
    const now = Date.now()
    const markets = Array.from(watches.values()).map(watch => {
      const quotes = watch.market.buckets.flatMap(bucket => {
        const ask = watch.currentAsk(bucket.token, now)
        return ask === null ? [] : [{ label: bucket.label, ask }]
      }).sort((a, b) => b.ask - a.ask)
      const bucketProgress = watch.progress(now, (token, at) => history.window(token, at, now, FLOOR, watch.market.city.minutes * 60_000))
        .map((bucket, index) => ({...bucket, bookCheck: bookChecks.get(watch.market.buckets[index].token)}))
      return { key: watch.market.key, cityId: watch.market.city.id, day: watch.market.day,
        slug: watch.market.slug, threshold: watch.market.city.threshold, accepting: watch.market.accepting,
        openingVerified: watch.openingVerified, outcome: outcomes.get(watch.market.key) ?? null,
        bucketCount: watch.market.buckets.length, quotedCount: quotes.length,
        endEvidence: liveJournal.endEvidence(watch.market.key), consumed: watch.consumed, closest: displayCandidate(bucketProgress, watch.market.city.threshold, now), decision: decisions.get(watch.market.key), bucketProgress,
        leadingBucket: quotes[0]?.label ?? null, leadingAsk: quotes[0]?.ask ?? null }
    })
    liveJournal.writeStatus({ runId, codeVersion:buildVersion, diagnostics:diagnostic?.stats(), phase, historySource: 'prices-history', connected: phase !== 'stopped' && socket?.readyState === WebSocket.OPEN,
      entrySignalSource: 'mechanical', ordersEnabled,
      lastMessageAt: lastActualMessage, lastDiscoveryAt: lastRefresh,
      subscribedAssets: subscribed.size, inFlight: inFlight.size, maxPrice, maxSpreadCents, maxSpendUsd, markets })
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
      removed.forEach(token => { subscribed.delete(token); snapshots.delete(token); sourceTimes.delete(token); bookChecks.delete(token) })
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
        terminalConfirmation.reset(key)
        requestBackoff.delete(key)
        pendingEvaluation.delete(key)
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
                const recorded = liveJournal.signal(target.key)
                if (recorded) {
                  outcomes.set(target.key, 'signal_detected')
                  decisions.set(target.key, {event: 'signal_detected', reason: null, at: recorded.at, bucket: recorded.bucket})
                }
                watch.consumed = Boolean(recorded) || hasClaim(target.key) || liveJournal.isEnded(target.key)
                watches.set(target.key, watch)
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
              if (previous) { previous.market.accepting = false; previous.gap() }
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
    bookChecks.clear()
    terminalConfirmation.reset()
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

  async function refreshTerminalMarkets() {
    if (checkingTerminal || stopping || socket?.readyState !== WebSocket.OPEN) return
    checkingTerminal = true
    try {
      for (const watch of Array.from(watches.values())) {
        const market = watch.market, key = market.key
        if (stopping) break
        if (watch.consumed || !market.accepting || !isLocalMarketDay(market) || inFlight.has(key) || liveJournal.hasClaim(key)) {
          terminalConfirmation.reset(key); continue
        }
        const revision = watch.revision, currentGeneration = generation
        const tokens = market.buckets.map(b=>b.token)
        try {
          const panel = await readTerminalPanel(tokens)
          if (stopping || generation!==currentGeneration || watch.revision!==revision || watches.get(key)!==watch ||
              socket?.readyState!==WebSocket.OPEN || watch.consumed || !watch.market.accepting ||
              !sameBuckets(market,watch.market) || !isLocalMarketDay(market) || inFlight.has(key) || liveJournal.hasClaim(key)) {
            terminalConfirmation.reset(key); continue
          }
          const at=Date.now(), leader=terminalConfirmation.observe(key,tokens,panel,at)
          if (!leader) continue
          const evidence={reason:'near_terminal' as const, token:leader.token,
            label:market.buckets.find(b=>b.token===leader.token)!.label, bid:leader.bid, ask:leader.ask,
            confirmedAt:at, otherBuckets:tokens.length-1}
          liveJournal.endDay(key,'near_terminal',evidence)
          watch.consumed=true
          outcomes.set(key,'near_terminal')
          log('city_day_ended',{cityDay:key,...evidence,panel})
        } catch(error) {
          terminalConfirmation.reset(key)
          log('terminal_check_failed',{cityDay:key,...errorFields(error)})
        }
      }
    } finally { checkingTerminal=false }
  }

  // Display-only REST snapshots: do not seed trading quotes or change eligibility.
  async function refreshDisplayBooks() {
    if (checkingBooks || stopping || socket?.readyState !== WebSocket.OPEN) return
    checkingBooks = true
    const currentGeneration = generation
    try {
      await Promise.all(Array.from(watches.values()).map(async watch => {
        if (!watch.market.accepting || watch.consumed) return
        const now = Date.now()
        const candidate = displayCandidate(watch.progress(now, (token, at) => history.window(token, at, now, FLOOR, watch.market.city.minutes * 60_000)), watch.market.city.threshold, now)
        const bucket = watch.market.buckets.find(b => b.label === candidate?.label)
        if (!bucket) return
        const revision = watch.tokenRevision(bucket.token)
        try {
          const book = await getAsk(bucket.token, 2_000)
          if (stopping || generation !== currentGeneration || watches.get(watch.market.key) !== watch ||
              watch.tokenRevision(bucket.token) !== revision) return
          if (!Number.isSafeInteger(book.at) || book.at <= 0 || book.at > Date.now() + 1_000) return
          bookChecks.set(bucket.token, {ask:book.best?.price ?? null, bid:book.bestBid, fetchedAt:Date.now()})
        } catch { bookChecks.delete(bucket.token) }
      }))
    } finally { checkingBooks = false }
  }

  async function evaluateEntry(watch: MarketWatch) {
    const market = watch.market, key = market.key, now = Date.now()
    const blocked = stopping ? 'worker_stopping' : watches.get(key) !== watch ? 'watch_replaced'
      : socket?.readyState !== WebSocket.OPEN ? 'socket_disconnected' : inFlight.has(key) ? 'execution_in_flight'
      : watch.consumed ? 'watch_consumed' : hasClaim(key) ? 'existing_order_claim'
      : liveJournal.isEnded(key) ? 'city_day_ended' : now < (requestBackoff.get(key) ?? 0) ? 'request_backoff' : undefined
    if (blocked) {
      try {
        if (blocked !== 'execution_in_flight') {
          const change=diagnosticChanges.observe(key,blocked,now)
          if(change)log('entry_waiting',{cityId:market.city.id,day:market.day,reason:blocked,retryNotBefore:requestBackoff.get(key),...change})
        }
      } catch {}
      return
    }
    const signal = currentEntrySignal(watch, now, settings.maxPrice, (token, at) => history.window(token, at, now, FLOOR, watch.market.city.minutes * 60_000))
    if (!signal?.bucket) {
      try {
        const checks = watch.market.buckets.map(bucket => {
          const ask = watch.currentAsk(bucket.token, now)
          const window = ask !== null && ask >= market.city.threshold && ask < settings.maxPrice
            ? history.window(bucket.token, now, now, FLOOR, market.city.minutes * 60_000) : undefined
          const reason = ask === null ? 'quote_missing_or_stale' : ask < market.city.threshold ? 'ask_below_threshold'
            : ask >= settings.maxPrice ? 'ask_at_or_above_cap' : window?.samples !== market.city.minutes ? 'history_incomplete'
            : window.minimum === null || window.minimum < FLOOR ? 'history_below_floor' : 'eligible'
          return {token:bucket.token,bucket:bucket.label,ask,reason,minutes:market.city.minutes,historySamples:window?.samples,historyMinimum:window?.minimum,
            historyFetchedAt:window?.fetchedAt,latestBelowFloor:window?.floorEvidence?.below.at(-1)}
        })
        const reason = !market.accepting ? 'market_not_accepting' : !isLocalMarketDay(market, now) ? 'not_local_today'
          : checks.filter(c=>c.reason==='eligible').length > 1 ? 'multiple_eligible_buckets' : 'conditions_waiting'
        const change = diagnosticChanges.observe(key, reason+':'+checks.map(c=>c.token+':'+c.reason).join(','), now)
        if(change)log('entry_waiting',{cityId:market.city.id,day:market.day,reason,threshold:market.city.threshold,cap:settings.maxPrice,floor:FLOOR,checks,...change})
      } catch { /* Diagnostic construction must never affect trading. */ }
      return
    }
    try {
      const change=diagnosticChanges.observe(key,'qualified',now)
      if(change)log('entry_wait_resolved',{cityId:market.city.id,day:market.day,...change})
    } catch {}
    signal.attemptId = randomUUID()
    const bucket = signal.bucket, revision = watch.revision, tokenRevision = watch.tokenRevision(bucket.token)
    inFlight.add(key)
    try {
      // Refresh a stale minute boundary before committing real money. An API
      // failure leaves the day unclaimed and the next evaluation can retry.
      if (ordersEnabled && !history.coversMinute(bucket.token, now)) {
        try { await history.refresh(bucket.token) }
        catch (error) {
          logDecision('execution_skipped', { cityDay: key, stage: 'history_refresh', ...errorFields(error), retryablePreSubmit: true })
          return
        }
        const at = Date.now()
        const fresh = currentEntrySignal(watch, at, settings.maxPrice,
          (token, time) => history.window(token, time, at, FLOOR, market.city.minutes * 60_000))
        if (!fresh || fresh.bucket?.token !== bucket.token) return
        Object.assign(signal, fresh)
      }
      await handleSignal(signal, settings, (cap) => {
        const continuityReason = entryContinuityReason(watch, market, bucket.token, revision, tokenRevision, {
          stopping, ended: liveJournal.isEnded(key) || Boolean(priorClaim?.get(key)), current: watches.get(key) === watch,
          connected: socket?.readyState === WebSocket.OPEN,
        })
        if (continuityReason) {
          log('submission_guard_rejected', {attemptId:signal.attemptId,cityId:market.city.id,day:market.day,token:bucket.token,reason:continuityReason,
            expectedRevision:revision,actualRevision:watch.revision,expectedTokenRevision:tokenRevision,actualTokenRevision:watch.tokenRevision(bucket.token)})
          return 'market_stream_changed'
        }
        const ask = watch.currentAsk(bucket.token, Date.now())
        if (ask === null) return 'stream_ask_missing'
        if (ask < market.city.threshold) return 'stream_ask_below_threshold'
        if (ask > cap) return 'stream_ask_above_cap'
        const at = Date.now()
        if (ordersEnabled && !history.coversMinute(bucket.token, at)) return 'history_no_longer_qualified'
        const window = history.window(bucket.token, at, at, FLOOR, market.city.minutes * 60_000)
        if (window.samples !== market.city.minutes || window.minimum === null || window.minimum < FLOOR) return 'history_no_longer_qualified'
      }, logDecision)
    } finally { inFlight.delete(key) }
  }

  function launchRecovery(watch: MarketWatch) {
    const key = watch.market.key
    // Coalesce updates arriving during an attempt, rather than losing them until the timer.
    if (inFlight.has(key)) { pendingEvaluation.add(key); return }
    void evaluateEntry(watch).catch(error => {
      log('execution_worker_failure', { cityDay: watch.market.key, ...errorFields(error) })
      stop('execution_worker_failure', 1)
    }).finally(() => {
      if (pendingEvaluation.delete(key) && !stopping) queueMicrotask(() => launchRecovery(watch))
    })
  }

  async function prefetchHistory() {
    if (stopping || refreshingHistory) return
    refreshingHistory = true
    try {
      const now = Date.now()
      const candidates = Array.from(assetWatches).flatMap(([token, watch]) => {
        if (!watch.market.accepting || !history.shouldRefresh(token, now) ||
          watch.consumed) return []
        if (watch.waitingCross?.bucket.token === token) return [{ token, watch, distance: 0 }]
        const ask = watch.currentAsk(token, now) ?? watch.recentSeenAsk(token, now) ??
          watch.market.buckets.find(bucket => bucket.token === token)?.indicativePrice ?? null
        const distance = ask === null ? Infinity : watch.market.city.threshold - ask
        return ask !== null && isNearThreshold(ask, watch.market.city.threshold) ? [{ token, watch, distance: Math.abs(distance) }] : []
      }).sort((a, b) => history.lastAttempt(a.token) - history.lastAttempt(b.token) || a.distance - b.distance)
      const batch = candidates.slice(0, 4)
      const refreshed = new Set<MarketWatch>()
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
          bookChecks.delete(token)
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
        bookChecks.delete(token)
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
      watch.update(panel, now, false)
      launchRecovery(watch)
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

  let reconciling = false
  async function reconcileOrders() {
    if (stopping || reconciling) return
    reconciling = true
    try { await reconcile(liveJournal, log, inFlight) }
    catch (error) { log('reconcile_failed', errorFields(error)) }
    finally { reconciling = false }
  }
  const timers = [
    setInterval(() => void reconcileOrders(), 30_000),
    setInterval(() => void refreshTerminalMarkets().catch(error => log('terminal_check_failed', errorFields(error))), 30_000),
    setInterval(() => void refreshDisplayBooks().catch(error => log('display_book_failed', errorFields(error))), 15_000),
    setInterval(() => { for (const watch of Array.from(watches.values())) launchRecovery(watch) }, 5_000),
    setInterval(() => void prefetchHistory().catch(error => log('price_history_prefetch_failed', errorFields(error))), 10_000),
    setInterval(() => void restoreMissingQuotes().catch(error => log('quote_recovery_failed', errorFields(error))), 15_000),
    setInterval(() => {
      try { publish() } catch {
        log('status_write_failed')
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

      log('heartbeat', { diagnostics:diagnostic?.stats(), markets: watches.size, assets: subscribed.size, inFlight: inFlight.size,
        connected: socket?.readyState === WebSocket.OPEN, lastMessageAgeMs: Date.now() - lastMessage, lastRefresh,
        observedPreopen: Array.from(watches.values()).filter(watch => watch.openingVerified).length, reasonCounts, timestampRejects, timestampSamples, flow, historyPrefetch })
    }, 60_000),
  ]

  function stop(reason: string, exitCode = 0) {
    if (stopping) return
    stopping = true
    try { publish('stopped') } catch { log('status_write_failed') }
    log('worker_stopping', { reason, inFlight: inFlight.size })
    timers.forEach(clearInterval)
    clearTimeout(reconnect)
    socket?.close()
    setTimeout(() => process.exit(exitCode), 2_000)
  }

  process.once('SIGINT', () => stop('SIGINT'))
  process.once('SIGTERM', () => stop('SIGTERM'))
  try { publish('starting') } catch { log('status_write_failed') }
  log('worker_started', { ordersEnabled, sizing, cityIds: cities.map(city => city.id), maxSpendUsd, maxPrice, maxSpreadCents, historySource: 'prices-history',
    nodeVersion: process.version, codeVersion: buildVersion, diagnosticRetentionDays:30 })
  void reconcileOrders()
  connect()
  await refresh()
}

void main().catch(error => {
  try { log('startup_failed', errorFields(error)) } catch { console.error(JSON.stringify({ runId, event: 'startup_log_failed' })) }
  process.exit(1)
})
