import { readDshOrderConfig } from '../weather-analysts/order-config'
import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { OrderJournal } from '../weather-entry/journal'
import { submitFirstDshBuy } from '../weather-analysts/first-buy'
import type { CityDayRecord } from '../weather-analysts/record'

test('DSH consumes the first publication independently and persists both legs across journal reopening', async () => {
  const now = new Date()
  const db = new Database(':memory:')
  const mechanicalDb = new Database(':memory:')
  try {
    const day = { cityId: 49, marketDate: now.toISOString().slice(0, 10), timezone: 'UTC', analysts: { dsh: [
      { id: 'wait', outcome: { status: 'completed', entryDecision: { action: 'WAIT' } } },
      ...['123', '456'].map(token => ({ id: token, outcome: { status: 'completed', finishedAt: now.toISOString(),
        entryDecision: { action: 'BUY_YES', token, expiresAt: new Date(+now + 60000).toISOString() } } })),
    ] } } as CityDayRecord
    const key = '49:' + day.marketDate
    new OrderJournal(mechanicalDb).claim(key, 'separate', '123', 5)
    const market = [{ conditionId: 'market', signingVersion: 3 as const, yesTokenId: '123' }]
    const journal = new OrderJournal(db)
    let sends = 0
    const api: NonNullable<Parameters<typeof submitFirstDshBuy>[6]> = {
      book: async () => ({ bestBid: .73, best: { price: .76, size: 10 }, tick: .01, minSize: 8, at: Date.now() }),
      warm: async () => ({}), fak: async () => assert.fail('expected a pair'),
      pair: async (input, guard, record) => {
        guard.beforeSubmit()
        assert.equal(input.amount, 4.25)
        assert.equal(input.maxSpend, 4.25)
        assert.equal(input.maxPrice, .95)
        assert.equal(input.tokenId, '123')
        assert.equal(input.gtd.price, .74)
        assert.equal(input.gtd.shares, 8)
        const result = { fak: { error: 'unknown' as const }, gtd: { orderId: 'gtd-1' } }
        record(result)
        sends++
        return result
      },
    }
    const config = readDshOrderConfig({ WEATHER_DSH_ORDERS_ENABLED: 'true', WEATHER_DSH_FAK_AMOUNT_USD: '4.25', WEATHER_DSH_GTD_SHARES: '8' })
    const fire = (j: OrderJournal, since = 0) => submitFirstDshBuy(day, market, j, config, new Set(), since, api)
    await fire(journal, +now + 1)
    assert.equal(journal.hasClaim(key), false)
    await Promise.all([fire(journal), fire(journal)])
    await fire(new OrderJournal(db))
    assert.equal(sends, 1)
    assert.equal(journal.pending()[0].status, 'unknown')
    assert.equal(journal.pendingGtd()[0].orderId, 'gtd-1')
    assert.equal(journal.pendingGtd()[0].shares, 8)
    assert.equal(db.prepare('SELECT reserved FROM weather_entry_claims WHERE key = ?').pluck().get(key), 4.25)
    const details = JSON.parse(String(db.prepare("SELECT fields FROM weather_entry_events WHERE event = 'dsh_order_attempt'").pluck().get()))
    assert.equal(details.maxSpendUsd, 4.25)
    assert.equal(details.gtdShares, 8)
    day.cityId = 7
    api.book = async () => ({ bestBid: .70, best: { price: .72, size: 10 }, tick: .01, minSize: 9, at: Date.now() })
    let soloOrders = 0
    api.fak = async (input, guard) => {
      guard?.beforeSubmit()
      assert.equal(input.amount, 4.25)
      assert.equal(input.maxPrice, .95)
      soloOrders++
      return { orderId: 'solo' }
    }
    await fire(journal)
    await fire(journal)
    assert.equal(soloOrders, 1)
    assert.equal(journal.pending().find(row => row.order_id === 'solo')?.status, 'acknowledged')
    day.cityId = 100
    for (const [price, bid, tick, expectedGtd] of [
      [.949, .948, .001, .948],
      [.95, .94, .01, .94],
      [.951, .95, .001, .95],
      [.97, .96, .01, .95],
      [.98, .94, .01, .95],
      [null, .96, .01, .95],
    ] as const) {
      day.cityId++
      const below = price !== null && price < .95
      api.book = async () => ({ bestBid: bid, best: price === null ? undefined : {price, size: 10},
        tick, minSize: 5, at: Date.now() })
      let submitted = false
      api.pair = async (input, guard, record) => {
        guard.beforeSubmit()
        assert.equal(input.amount, below ? 4.25 : 5)
        assert.equal(input.maxSpend, input.amount)
        assert.equal(input.maxPrice, .95)
        assert.equal(input.gtd.price, expectedGtd)
        assert.equal(input.gtd.shares, below ? 8 : 5)
        submitted = true
        const result = {fak: {orderId: 'fak'}, gtd: {orderId: 'gtd'}}
        record(result)
        return result
      }
      await fire(journal)
      assert.equal(submitted, true)
      assert.equal(db.prepare('SELECT reserved FROM weather_entry_claims WHERE key=?').pluck()
        .get(day.cityId + ':' + day.marketDate), below ? 4.25 : 5)
    }
    day.cityId = 6
    api.book = async () => { throw new Error('book_http_error') }
    await fire(journal)
    assert.equal(journal.hasClaim('6:' + day.marketDate), true)
    api.book = async () => assert.fail('a failed preparation must not retry')
    await fire(journal)
    assert.equal(sends, 1)
  } finally { db.close(); mechanicalDb.close() }
})

test('DSH order config defaults and invalid live sizes', () => {
  assert.deepEqual(readDshOrderConfig({}), { enabled: false, fakAmountUsd: 7, gtdShares: 7, highAskFakAmountUsd: 5, highAskGtdShares: 5, maxPrice: .95 })
  assert.equal(readDshOrderConfig({ WEATHER_DSH_MAX_PRICE_CENTS: '94' }).maxPrice, .94)
  for (const key of ['WEATHER_DSH_FAK_AMOUNT_USD', 'WEATHER_DSH_GTD_SHARES', 'WEATHER_DSH_HIGH_ASK_FAK_AMOUNT_USD', 'WEATHER_DSH_HIGH_ASK_GTD_SHARES']) {
    for (const value of ['', '0', '-1', 'Infinity', 'abc']) {
      assert.throws(() => readDshOrderConfig({ WEATHER_DSH_ORDERS_ENABLED: 'true', [key]: value }), new RegExp(key))
    }
  }
})
