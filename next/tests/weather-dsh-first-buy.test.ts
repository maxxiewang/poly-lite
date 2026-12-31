import { readDshOrderConfig } from '../weather-analysts/order-config'
import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { DshOrderJournal as OrderJournal } from '../weather-analysts/order-journal'
import { submitFirstDshBuy } from '../weather-analysts/first-buy'
import { DSH_INPUT_VERSION, type CityDayRecord } from '../weather-analysts/record'

const passingHistory = async (_token: string, end: number) => Array.from({ length: 36 }, (_, index) => ({ t: end - (36 - index) * 60, p: .8 }))

test('DSH consumes the first publication independently and persists both legs across journal reopening', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T12:00:00Z') })
  const now = new Date()
  const db = new Database(':memory:')
  const mechanicalDb = new Database(':memory:')
  try {
    const day = { cityId: 49, marketDate: now.toISOString().slice(0, 10), timezone: 'UTC', analysts: { dsh: [
      { id: 'wait', outcome: { status: 'completed', entryDecision: { action: 'WAIT' } } },
      ...['123', '456'].map(token => ({ id: token, outcome: { status: 'completed', inputVersion: DSH_INPUT_VERSION, finishedAt: now.toISOString(),
        entryDecision: { action: 'BUY_YES', token, expiresAt: new Date(+now + 60000).toISOString() } } })),
    ] } } as CityDayRecord
    const key = '49:' + day.marketDate
    new OrderJournal(mechanicalDb).claim(key, 'separate', '123', 5)
    const market = [{ conditionId: 'market', signingVersion: 3 as const, yesTokenId: '123' }]
    const journal = new OrderJournal(db)
    let sends = 0
    const api: NonNullable<Parameters<typeof submitFirstDshBuy>[6]> = {
      history: passingHistory,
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
      [.91, .61, .01, .66],
      [.949, .948, .001, .948],
      [.95, .94, .01, .94],
    ] as const) {
      day.cityId++
      const below = price < .95
      api.book = async () => ({ bestBid: bid, best: {price, size: 10},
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
    let unexpectedOrders = 0
    api.fak = api.pair = async () => { unexpectedOrders++; throw new Error('unexpected order') }
    for (const price of [.951, .97, .98, null]) {
      day.cityId++
      const cityDay = day.cityId + ':' + day.marketDate
      api.book = async () => ({ bestBid: .94, best: price === null ? undefined : { price, size: 10 },
        tick: .001, minSize: 5, at: Date.now() })
      await fire(journal)
      api.book = async () => ({ bestBid: .90, best: { price: .91, size: 10 }, tick: .01, minSize: 5, at: Date.now() })
      await fire(new OrderJournal(db))
      assert.equal(unexpectedOrders, 0)
      assert.deepEqual(db.prepare('SELECT status,reserved FROM weather_entry_claims WHERE key=?').get(cityDay),
        { status: 'closed', reserved: 0 })
      const skipped = db.prepare("SELECT fields FROM weather_entry_events WHERE city_key=? AND event='dsh_order_skipped'").pluck().all(cityDay)
      assert.equal(skipped.length, 1)
      assert.equal(JSON.parse(String(skipped[0])).reason, price === null ? 'ask_missing' : 'ask_above_cap')
    }
    for (const [bid, reason] of [[null, 'bid_missing'], [.60, 'bid_at_or_below_60'],
      [.61, 'spread_above_cap'], [.93, 'crossed_book']] as const) {
      day.cityId++
      api.book = async () => ({ bestBid: bid, best: { price: .92, size: 10 }, tick: .01, minSize: 5, at: Date.now() })
      await fire(journal)
      const fields = db.prepare("SELECT fields FROM weather_entry_events WHERE city_key=? AND event='dsh_order_skipped'")
        .pluck().get(day.cityId + ':' + day.marketDate)
      assert.equal(JSON.parse(String(fields)).reason, reason)
      assert.equal(unexpectedOrders, 0)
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

test('global entry analysis switch overrides order activation and rejects typos', () => {
  const env = { WEATHER_DSH_ORDERS_ENABLED: 'true' }
  assert.equal(readDshOrderConfig(env).enabled, true)
  const off = readDshOrderConfig({ ...env, WEATHER_DSH_ANALYSIS_ENABLED: 'false' })
  assert.equal(off.analysisEnabled, false)
  assert.equal(off.enabled, false)
  assert.throws(() => readDshOrderConfig({ ...env, WEATHER_DSH_ANALYSIS_ENABLED: 'off' }), /WEATHER_DSH_ANALYSIS_ENABLED/)
})

test('DSH order config defaults and invalid live sizes', () => {
  assert.deepEqual(readDshOrderConfig({}), { analysisEnabled: true, enabled: false, earlyFakAmountUsd: 5, earlyGtdShares: 5, fakAmountUsd: 7, gtdShares: 7, highAskFakAmountUsd: 5, highAskGtdShares: 5, maxPrice: .95, maxSpreadCents: 30 })
  assert.equal(readDshOrderConfig({ WEATHER_DSH_MAX_PRICE_CENTS: '94' }).maxPrice, .94)
  for (const key of ['WEATHER_ENTRY_MAX_SPREAD_CENTS', 'WEATHER_DSH_EARLY_FAK_AMOUNT_USD', 'WEATHER_DSH_EARLY_GTD_SHARES', 'WEATHER_DSH_FAK_AMOUNT_USD', 'WEATHER_DSH_GTD_SHARES', 'WEATHER_DSH_HIGH_ASK_FAK_AMOUNT_USD', 'WEATHER_DSH_HIGH_ASK_GTD_SHARES']) {
    for (const value of ['', '0', '-1', 'Infinity', 'abc']) {
      assert.throws(() => readDshOrderConfig({ WEATHER_DSH_ORDERS_ENABLED: 'true', [key]: value }), new RegExp(key))
    }
  }
})

test('DSH sizes by local preparation hour and keeps the ask cap before 08:00', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  const config = readDshOrderConfig({
    WEATHER_DSH_ORDERS_ENABLED: 'true',
    WEATHER_DSH_EARLY_FAK_AMOUNT_USD: '6.25',
    WEATHER_DSH_EARLY_GTD_SHARES: '9',
  })
  for (const [utc, timezone, ask, expected] of [
    ['2026-07-01T05:00:00Z', 'America/Chicago', .80, [6.25, 6.25, 9]],
    ['2026-07-01T12:59:59Z', 'America/Chicago', .94, [6.25, 6.25, 9]],
    ['2026-07-01T13:00:00Z', 'America/Chicago', .94, [7, 7, 7]],
    ['2026-12-01T13:59:59Z', 'America/Chicago', .95, [6.25, 6.25, 9]],
    ['2026-12-01T13:59:59Z', 'America/Chicago', .96, null],
    ['2026-12-01T13:59:59Z', 'America/Chicago', null, null],
    ['2026-12-01T14:00:00Z', 'America/Chicago', .95, [5, 5, 5]],
    ['2026-12-01T23:59:59Z', 'Asia/Shanghai', .94, [6.25, 6.25, 9]],
    ['2026-12-02T00:00:00Z', 'Asia/Shanghai', .94, [7, 7, 7]],
  ] as const) {
    t.mock.timers.setTime(Date.parse(utc))
    const db = new Database(':memory:')
    t.after(()=>db.close())
    const marketDate = new Intl.DateTimeFormat('en-CA',{timeZone:timezone}).format(new Date())
    const day = { cityId: 1, marketDate, timezone, analysts: { dsh: [
      { id: 'a', outcome: { status: 'completed', inputVersion: DSH_INPUT_VERSION, finishedAt: utc,
        entryDecision: { action: 'BUY_YES', token: '1', expiresAt: new Date(Date.now()+60000).toISOString() } } },
    ] } } as CityDayRecord
    const sent:number[][] = []
    await submitFirstDshBuy(day,[{conditionId:'c',signingVersion:3,yesTokenId:'1'}],new OrderJournal(db),config,new Set(),0,{
      history: passingHistory,
      book:async()=>({bestBid:.76,best:ask===null?undefined:{price:ask,size:10},tick:.01,minSize:5,at:Date.now()}),
      warm:async()=>({}),
      fak:async()=>{sent.push([]);return {orderId:'solo'}},
      pair:async(input,guard,record)=>{
        guard.beforeSubmit()
        sent.push([input.amount,input.maxSpend,input.gtd.shares])
        const result={fak:{orderId:'f'},gtd:{orderId:'g'}}
        record(result)
        return result
      },
    })
    assert.deepEqual(sent,expected ? [expected] : [],utc)
  }
})

test('DSH final order history gate blocks both legs on a flat 65¢, a dip or incomplete history', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-17T22:23:02Z') })
  const config = readDshOrderConfig({ WEATHER_DSH_ORDERS_ENABLED: 'true' })
  const now = Date.now()
  const marketDate = '2026-12-17'
  const market = [{ conditionId: 'market', signingVersion: 3 as const, yesTokenId: '123' }]
  for (const scenario of ['exact_floor', 'ksfo_dip', 'missing', 'unavailable']) {
    const db = new Database(':memory:')
    t.after(() => db.close())
    const day = { cityId: 37, marketDate, timezone: 'America/Los_Angeles', analysts: { dsh: [{
      id: 'first', trigger: 'market', outcome: { status: 'completed', inputVersion: DSH_INPUT_VERSION,
        finishedAt: new Date(now).toISOString(), entryDecision: { action: 'BUY_YES', token: '123', expiresAt: new Date(now + 300_000).toISOString() } },
    }] } } as CityDayRecord
    const journal = new OrderJournal(db)
    let sent = 0
    await submitFirstDshBuy(day, market, journal, config, new Set(), 0, {
      book: async () => ({ bestBid: .85, best: { price: .92, size: 10 }, tick: .01, minSize: 5, at: Date.now() }),
      warm: async () => ({}),
      history: async (token, end) => {
        if (scenario === 'unavailable') throw new Error('price_history_http_error')
        const points = await passingHistory(token, end)
        if (scenario === 'missing') return points.slice(-2)
        if (scenario === 'exact_floor') return points.map(p => ({ ...p, p: .65 }))
        points[points.length - 26].p = .325 // KSFO's 13:57 dip, within the last 30 minutes
        return points
      },
      fak: async () => { sent++; return { orderId: 'invalid' } },
      pair: async () => { sent++; return { fak: { orderId: 'invalid' }, gtd: { orderId: 'invalid' } } },
    })
    assert.equal(sent, 0, scenario)
    assert.equal(db.prepare("SELECT COUNT(*) FROM weather_entry_events WHERE event='dsh_order_attempt'").pluck().get(), 0)
    const event = JSON.parse(String(db.prepare("SELECT fields FROM weather_entry_events WHERE event='dsh_order_skipped'").pluck().get()))
    assert.equal(event.reason, 'dsh_history_30m_not_passed')
    assert.notEqual(event.history30m.state, 'pass')
    assert.deepEqual(db.prepare('SELECT status,reserved,order_id FROM weather_entry_claims').get(), { status: 'closed', reserved: 0, order_id: null })
  }
})

test('DSH rechecks a newly completed price minute during preparation and blocks it at final dispatch', async t => {
  const start = Date.parse('2026-12-17T22:50:58Z')
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const cfg = readDshOrderConfig({ WEATHER_DSH_ORDERS_ENABLED: 'true' })
  for (const phase of ['history_fetch', 'dispatch']) {
    t.mock.timers.setTime(start)
    const db = new Database(':memory:')
    t.after(() => db.close())
    const journal = new OrderJournal(db)
    const day = { cityId: 37, marketDate: '2026-12-17', timezone: 'America/Los_Angeles', analysts: { dsh: [{
      id: 'first', trigger: 'market', outcome: { status: 'completed', inputVersion: DSH_INPUT_VERSION,
        finishedAt: new Date(start).toISOString(), entryDecision: { action: 'BUY_YES', token: '123', expiresAt: new Date(start + 300_000).toISOString() } },
    }] } } as CityDayRecord
    let reads = 0
    let sent = 0
    await submitFirstDshBuy(day, [{ conditionId: 'market', signingVersion: 3, yesTokenId: '123' }], journal, cfg, new Set(), 0, {
      book: async () => ({ bestBid: .8, best: { price: .92, size: 10 }, tick: .01, minSize: 10, at: Date.now() }),
      warm: async () => ({}),
      history: async (token, end) => {
        reads++
        const points = await passingHistory(token, end)
        if (phase === 'history_fetch' && reads === 1) t.mock.timers.setTime(start + 2000)
        if (reads === 2) points.push({ t: end - 1, p: .65 })
        return points
      },
      fak: async (_input, guard) => {
        t.mock.timers.setTime(start + 2000)
        guard?.beforeSubmit()
        sent++
        return { orderId: 'invalid' }
      },
      pair: async () => assert.fail('unexpected GTD'),
    })
    assert.equal(reads, phase === 'history_fetch' ? 2 : 1)
    assert.equal(sent, 0)
    const event = JSON.parse(String(db.prepare("SELECT fields FROM weather_entry_events WHERE event='dsh_order_skipped'").pluck().get()))
    assert.equal(event.reason, 'dsh_history_30m_not_passed')
  }
})
