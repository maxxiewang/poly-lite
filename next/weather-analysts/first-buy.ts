import type { readDshOrderConfig } from './order-config'
import type { CityDayRecord } from './record'
import { OrderJournal } from '../weather-entry/journal'
import { getAsk } from '../weather-entry/markets'
import { errorFields, weatherEntryGtdPrice, WARM_TIMEOUT_MS } from '../weather-entry/execution'
import { placePolymarketFakOrder, placeWeatherEntryPair, warmPolymarketBuyExecution } from '../services/polymarket/fak-order-client'

type Market = { yesTokenId?: string | null; conditionId?: string; signingVersion?: 2 | 3 }
const orders = { book: getAsk, warm: warmPolymarketBuyExecution, pair: placeWeatherEntryPair, fak: placePolymarketFakOrder }

export async function submitFirstDshBuy(day: CityDayRecord, markets: Market[], journal: OrderJournal,
  config: ReturnType<typeof readDshOrderConfig>, active: Set<string>, enabledSince: number, api = orders) {
  const run = day.analysts.dsh.find(r => r.trigger !== 'settlement' && r.outcome.status === 'completed' &&
    r.outcome.entryDecision?.action === 'BUY_YES')
  if (run?.outcome.status !== 'completed' || run.outcome.entryDecision?.action !== 'BUY_YES' ||
      Date.parse(run.outcome.finishedAt) < enabledSince) return
  const { token, expiresAt } = run.outcome.entryDecision
  const key = day.cityId + ':' + day.marketDate
  if (journal.claim(key, run.id, token, 0) !== 'claimed') return
  active.add(key)
  let submitting = false
  try {
    const market = markets.find(m => m.yesTokenId === token)
    if (!market?.conditionId || !market.signingVersion) throw new Error('missing_market_identity')
    const deadlineMs = Date.parse(expiresAt)
    const beforeSubmit = () => {
      if (Date.now() >= deadlineMs || new Intl.DateTimeFormat('en-CA', { timeZone: day.timezone })
        .format(new Date()) !== day.marketDate) throw Object.assign(new Error('signal_expired'), { name: 'OrderNotSentError' })
    }
    beforeSubmit()
    const [book] = await Promise.all([api.book(token), api.warm({ conditionId: market.conditionId }, WARM_TIMEOUT_MS)])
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
    const localHour = Number(new Intl.DateTimeFormat('en-US', {
      timeZone: day.timezone, hour: '2-digit', hourCycle: 'h23',
    }).format(new Date()))
    const sizeBand = localHour < 8 ? 'early' : ask >= 0.95 ? 'high_ask' : 'regular'
    const [fakAmountUsd, gtdShares] = sizeBand === 'early' ? [5, 5]
      : sizeBand === 'high_ask' ? [config.highAskFakAmountUsd, config.highAskGtdShares]
      : [config.fakAmountUsd, config.gtdShares]
    journal.setClaimAmount(key, fakAmountUsd)
    const input = { tokenId: token, signingVersion: market.signingVersion, amount: fakAmountUsd, maxSpend: fakAmountUsd, maxPrice }
    const guard = { conditionId: market.conditionId, deadlineMs, beforeSubmit }
    const bid = book.bestBid
    const improved = bid === null ? null : weatherEntryGtdPrice(bid, ask, book.tick, maxPrice)
    const passivePrice = bid === null ? 0 : improved ?? Math.min(bid, maxPrice)
    beforeSubmit()
    journal.recordEvent(new Date().toISOString(), run.id, 'dsh_order_attempt', {
      cityDay: key, token, maxSpendUsd: fakAmountUsd, maxPrice, bestBid: bid, bestAsk: ask,
      signingVersion: market.signingVersion, gtdShares, passivePrice, sizeBand, localHour, timezone: day.timezone,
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
    const details = { ...errorFields(error), stage: submitting ? 'submit' : 'prepare' }
    journal.update(key, known ? 'closed' : 'unknown', null, details)
    journal.updateGtd(key, known ? 'rejected' : 'unknown', null, details)
  } finally { active.delete(key) }
}
