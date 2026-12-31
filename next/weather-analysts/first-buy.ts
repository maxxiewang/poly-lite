import type { readDshOrderConfig } from './order-config'
import { DSH_INPUT_VERSION, type CityDayRecord } from './record'
import { setTimeout as sleep } from 'node:timers/promises'
import { DshOrderJournal, isDshTimeout } from './order-journal'
import { getAsk } from '../weather-entry/markets'
import { errorFields, weatherEntryGtdPrice, WARM_TIMEOUT_MS } from '../weather-entry/execution'
import { placePolymarketFakOrder, placeWeatherEntryPair, warmPolymarketBuyExecution } from '../services/polymarket/fak-order-client'
import { fetchMinutePriceHistory, type HistoryPoint } from '../weather-entry/price-history'
import { dshHistoryGate, dshHistoryQueryCoversTime } from './history-gate'

type Market = { yesTokenId?: string | null; conditionId?: string; signingVersion?: 2 | 3 }
const orders = { book: getAsk, warm: warmPolymarketBuyExecution, pair: placeWeatherEntryPair, fak: placePolymarketFakOrder, history: fetchMinutePriceHistory }

export async function submitFirstDshBuy(day: CityDayRecord, markets: Market[], journal: DshOrderJournal,
  config: ReturnType<typeof readDshOrderConfig>, active: Set<string>, enabledSince: number, api = orders, publishedId?: string) {
  const key = day.cityId + ':' + day.marketDate
  if (!config.enabled || active.has(key)) return
  const runs = day.analysts.dsh
  const recovering = journal.hasClaim(key)
  // A polling cycle or restart must never replay a historical recommendation.
  if (recovering && (!publishedId || runs.at(-1)?.id !== publishedId)) return
  const run = recovering ? runs.at(-1) : runs.find(r => r.trigger !== 'settlement' &&
    r.outcome.status === 'completed' && r.outcome.entryDecision?.action === 'BUY_YES')
  if (!run || run.trigger === 'settlement' || run.outcome.status !== 'completed' ||
      run.outcome.inputVersion !== DSH_INPUT_VERSION || run.outcome.entryDecision?.action !== 'BUY_YES' ||
      !(Date.parse(run.outcome.finishedAt) >= enabledSince)) return
  const { token, expiresAt } = run.outcome.entryDecision
  const deadlineMs = Date.parse(expiresAt)
  if (recovering) {
    if (!(Date.now() < deadlineMs) || !journal.claimAfterTimeout(key, run.id, token, Date.parse(run.outcome.finishedAt))) return
  } else if (journal.claim(key, run.id, token, 0) !== 'claimed') return
  active.add(key)
  let submitting = false
  try {
    const market = markets.find(m => m.yesTokenId === token)
    if (!market?.conditionId || !market.signingVersion) throw new Error('missing_market_identity')
    const checkSignal = () => {
      if (!(Date.now() < deadlineMs) || new Intl.DateTimeFormat('en-CA', { timeZone: day.timezone })
        .format(new Date()) !== day.marketDate) throw Object.assign(new Error('signal_expired'), { name: 'OrderNotSentError' })
    }
    const conditionId = market.conditionId
    const prepare = async () => {
      for (let attempt = 0; ; attempt++) {
        checkSignal()
        // Settle both reads before retrying. No submission is inside this loop.
        const [book, warm] = await Promise.allSettled([
          api.book(token), api.warm({ conditionId }, WARM_TIMEOUT_MS),
        ])
        if (book.status === 'fulfilled' && warm.status === 'fulfilled') return book.value
        const failures = [book, warm].flatMap((r, i) => r.status === 'rejected'
          ? [{ source: i ? 'warm' : 'book', error: r.reason, ...errorFields(r.reason) }] : [])
        const permanent = failures.find(f => !isDshTimeout(f.errorCategory))
        const failure = permanent ?? failures[0]
        const delayMs = 500 * 2 ** attempt
        const retry = !permanent && attempt < 3 && Date.now() + delayMs < deadlineMs
        journal.recordEvent(new Date().toISOString(), run.id, retry ? 'dsh_prepare_retry' : 'dsh_prepare_failed', {
          cityDay: key, attempt: attempt + 1, source: failure.source, errorCategory: failure.errorCategory,
          ...(retry ? { delayMs } : {}),
        })
        if (!retry) throw failure.error
        await sleep(delayMs)
      }
    }
    const book = await prepare()
    checkSignal()
    if (!(book.tick > 0 && book.tick < 1)) throw new Error('invalid_book_tick')
    const maxPrice = Number((Math.floor(Math.min(config.maxPrice, 1 - book.tick) / book.tick + 1e-8) * book.tick).toFixed(8))
    if (maxPrice <= 0) throw new Error('invalid_price_cap')
    const ask = book.best?.price
    if (ask == null || ask > maxPrice) {
      const reason = ask == null ? 'ask_missing' : 'ask_above_cap'
      const details = { stage: 'prepare', reason, bestAsk: ask ?? null, maxPrice }
      journal.update(key, 'closed', null, details)
      journal.recordEvent(new Date().toISOString(), run.id, 'dsh_order_skipped', { cityDay: key, token, ...details })
      return
    }
    const bid = book.bestBid
    const { maxSpreadCents } = config
    const spreadCents = bid === null ? null : (ask - bid) * 100
    if (bid === null || bid <= .60 || bid > ask || spreadCents === null || !Number.isFinite(spreadCents) || spreadCents > maxSpreadCents + 1e-9) {
      const reason = bid === null ? 'bid_missing' : bid <= .60 ? 'bid_at_or_below_60'
        : bid > ask ? 'crossed_book' : 'spread_above_cap'
      const details = { stage: 'prepare', reason, bestAsk: ask, bestBid: bid, spreadCents, maxSpreadCents }
      journal.update(key, 'closed', null, details)
      journal.recordEvent(new Date().toISOString(), run.id, 'dsh_order_skipped', { cityDay: key, token, ...details })
      return
    }
    // The model's input can already be stale. Every FAK/GTD submission needs its own fresh 30-minute history check.
    let historyPoints: HistoryPoint[] | null = null
    let historyIssue: string | undefined
    let historyEnd = 0
    let historyFetchedAt = 0
    for (let attempt = 0; attempt < 2; attempt++) {
      checkSignal()
      historyEnd = Math.ceil(Date.now() / 1000)
      try {
        historyPoints = await api.history(token, historyEnd, AbortSignal.timeout(8000), 36 * 60)
      } catch (error) {
        historyIssue = `历史读取失败：${errorFields(error).errorCategory}`
      }
      historyFetchedAt = Date.now()
      if (historyIssue || dshHistoryQueryCoversTime(historyEnd, historyFetchedAt)) break
    }
    if (!historyIssue && !dshHistoryQueryCoversTime(historyEnd, historyFetchedAt)) historyIssue = '历史查询未覆盖最新完成的分钟'
    const history30m = dshHistoryGate(historyPoints, historyFetchedAt, historyFetchedAt, historyIssue)
    if (history30m.state !== 'pass') {
      const details = { stage: 'prepare', reason: 'dsh_history_30m_not_passed', history30m }
      journal.update(key, 'closed', null, details)
      journal.recordEvent(new Date().toISOString(), run.id, 'dsh_order_skipped', { cityDay: key, token, ...details })
      return
    }
    const beforeSubmit = () => {
      checkSignal()
      const at = Date.now()
      const issue = dshHistoryQueryCoversTime(historyEnd, at) ? undefined : '提交前出现新的分钟档，历史需要重新读取'
      const currentHistory = dshHistoryGate(historyPoints, at, historyFetchedAt, issue)
      if (currentHistory.state !== 'pass') throw Object.assign(new Error('dsh_history_30m_guard_failed'), {
        name: 'OrderNotSentError', history30m: currentHistory,
      })
    }
    beforeSubmit()
    const localHour = Number(new Intl.DateTimeFormat('en-US', {
      timeZone: day.timezone, hour: '2-digit', hourCycle: 'h23',
    }).format(new Date()))
    const sizeBand = localHour < 8 ? 'early' : ask >= 0.95 ? 'high_ask' : 'regular'
    const [fakAmountUsd, gtdShares] = sizeBand === 'early' ? [config.earlyFakAmountUsd, config.earlyGtdShares]
      : sizeBand === 'high_ask' ? [config.highAskFakAmountUsd, config.highAskGtdShares]
      : [config.fakAmountUsd, config.gtdShares]
    journal.setClaimAmount(key, fakAmountUsd)
    const input = { tokenId: token, signingVersion: market.signingVersion, amount: fakAmountUsd, maxSpend: fakAmountUsd, maxPrice }
    const guard = { conditionId: market.conditionId, deadlineMs, beforeSubmit }
    const improved = weatherEntryGtdPrice(bid, ask, book.tick, maxPrice)
    const passivePrice = improved ?? Math.min(bid, maxPrice)
    beforeSubmit()
    journal.recordEvent(new Date().toISOString(), run.id, 'dsh_order_attempt', {
      cityDay: key, token, maxSpendUsd: fakAmountUsd, maxPrice, bestBid: bid, bestAsk: ask, spreadCents, maxSpreadCents,
      signingVersion: market.signingVersion, gtdShares, passivePrice, sizeBand, localHour, timezone: day.timezone, history30m,
    })
    if (passivePrice > 0 && passivePrice < ask && book.minSize <= gtdShares) {
      const gtd = { price: passivePrice, shares: gtdShares, expiresAt: Math.floor(Date.now() / 1000) + 1800 }
      journal.planGtd(key, token, gtd)
      submitting = true
      await api.pair({ ...input, gtd }, guard, ({ fak, gtd: limit }) => {
        journal.recordPair(key, fak, limit)
      })
    } else {
      journal.recordEvent(new Date().toISOString(), run.id, 'gtd_skipped', { cityDay: key, reason: 'no_valid_passive_quote' })
      submitting = true
      const result = await api.fak(input, guard) as { orderId?: string; status?: string }
      if (!result?.orderId) throw new Error('missing_order_id')
      journal.update(key, 'acknowledged', result.orderId, { status: result.status })
    }
  } catch (error) {
    const known = !submitting || (error instanceof Error && ['OrderNotSentError', 'RequestRejectedError'].includes(error.name))
    const history30m = error instanceof Error && 'history30m' in error ? error.history30m : undefined
    const details = { ...errorFields(error), stage: submitting ? 'submit' : 'prepare', ...(history30m ? { reason: 'dsh_history_30m_not_passed', history30m } : {}) }
    journal.update(key, known ? 'closed' : 'unknown', null, details)
    journal.updateGtd(key, known ? 'rejected' : 'unknown', null, details)
    if (history30m) journal.recordEvent(new Date().toISOString(), run.id, 'dsh_order_skipped', { cityDay: key, token, ...details })
  } finally { active.delete(key) }
}
