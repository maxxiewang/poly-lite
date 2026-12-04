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
      book: async () => ({ bestBid: .73, best: { price: .76, size: 10 }, tick: .01, minSize: 5, at: Date.now() }),
      warm: async () => ({}), fak: async () => assert.fail('expected a pair'),
      pair: async (input, guard, record) => {
        guard.beforeSubmit()
        assert.equal(input.amount, 3)
        assert.equal(input.maxSpend, 3)
        assert.equal(input.maxPrice, .99)
        assert.equal(input.tokenId, '123')
        assert.equal(input.gtd.price, .74)
        assert.equal(input.gtd.shares, 5)
        const result = { fak: { error: 'unknown' as const }, gtd: { orderId: 'gtd-1' } }
        record(result)
        sends++
        return result
      },
    }
    const fire = (j: OrderJournal, since = 0) => submitFirstDshBuy(day, market, j, .99, new Set(), since, api)
    await fire(journal, +now + 1)
    assert.equal(journal.hasClaim(key), false)
    await Promise.all([fire(journal), fire(journal)])
    await fire(new OrderJournal(db))
    assert.equal(sends, 1)
    assert.equal(journal.pending()[0].status, 'unknown')
    assert.equal(journal.pendingGtd()[0].orderId, 'gtd-1')
    day.cityId = 7
    api.book = async () => ({ bestBid: null, best: { price: .72, size: 10 }, tick: .01, minSize: 5, at: Date.now() })
    let soloOrders = 0
    api.fak = async (input, guard) => {
      guard?.beforeSubmit()
      assert.equal(input.amount, 3)
      soloOrders++
      return { orderId: 'solo' }
    }
    await fire(journal)
    await fire(journal)
    assert.equal(soloOrders, 1)
    assert.equal(journal.pending().find(row => row.order_id === 'solo')?.status, 'acknowledged')
    day.cityId = 6
    api.book = async () => { throw new Error('book_http_error') }
    await fire(journal)
    assert.equal(journal.hasClaim('6:' + day.marketDate), true)
    api.book = async () => assert.fail('a failed preparation must not retry')
    await fire(journal)
    assert.equal(sends, 1)
  } finally { db.close(); mechanicalDb.close() }
})
