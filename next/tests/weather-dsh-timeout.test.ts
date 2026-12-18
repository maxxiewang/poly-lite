import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import Database from 'better-sqlite3'
import { DshOrderJournal } from '../weather-analysts/order-journal'
import { submitFirstDshBuy } from '../weather-analysts/first-buy'
import { readDshOrderConfig } from '../weather-analysts/order-config'
import { DSH_INPUT_VERSION, type CityDayRecord } from '../weather-analysts/record'

const start = Date.parse('2026-12-16T04:13:35.357Z')
const key = '49:2026-12-16'
const config = readDshOrderConfig({ WEATHER_DSH_ORDERS_ENABLED: 'true' })
const timeout = () => new DOMException('timeout', 'TimeoutError')
function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const db = new Database(':memory:')
  t.after(() => db.close())
  const journal = new DshOrderJournal(db)
  const day = {
    cityId: 49,
    marketDate: '2026-12-16',
    timezone: 'Asia/Shanghai',
    analysts: { dsh: [] },
  } as unknown as CityDayRecord
  function publish(id: string, validMs = 60000) {
    day.analysts.dsh.push({
      id,
      trigger: 'market',
      outcome: {
        status: 'completed',
        inputVersion: DSH_INPUT_VERSION,
        finishedAt: new Date().toISOString(),
        entryDecision: {
          action: 'BUY_YES',
          token: '123',
          expiresAt: new Date(Date.now() + validMs).toISOString(),
        },
      },
    } as CityDayRecord['analysts']['dsh'][number])
  }
  publish('first')
  const sent: string[] = []
  const api: NonNullable<Parameters<typeof submitFirstDshBuy>[6]> = {
    history: async (_token, end) => Array.from({ length: 36 }, (_, index) => ({ t: end - (36 - index) * 60, p: .8 })),
    book: async () => ({
      bestBid: null,
      best: { price: 0.9, size: 20 },
      tick: 0.01,
      minSize: 5,
      at: Date.now(),
    }),
    warm: async () => ({}),
    fak: async (input) => {
      sent.push(input.tokenId)
      return { orderId: 'ok' }
    },
    pair: async () => {
      throw Error('unexpected pair')
    },
  }
  const fire = (publishedId?: string, j = journal) =>
    submitFirstDshBuy(
      day,
      [{ yesTokenId: '123', conditionId: 'condition', signingVersion: 3 }],
      j,
      config,
      new Set(),
      0,
      api,
      publishedId,
    )
  return { db, journal, day, api, sent, fire, publish }
}

test('DSH never claims a pre-upgrade BUY that lacked the market-day METAR gate', async t => {
  const { day, journal, fire, sent } = fixture(t)
  const first = day.analysts.dsh[0].outcome
  assert.ok(first.status === 'completed')
  first.inputVersion = 2
  await fire()
  assert.equal(journal.hasClaim(key), false)
  assert.deepEqual(sent, [])
})

test('DSH retries only book/warm timeouts, refreshes ask and submits once', async (t) => {
  const { db, api, sent, fire } = fixture(t)
  const book = api.book
  let reads = 0
  api.book = async (token) => {
    if (++reads === 1) throw timeout()
    return book(token)
  }
  api.warm = async () => {
    if (reads === 2) throw Error('warm_execution_timeout')
    return {}
  }
  await Promise.all([fire('first'), fire('first')])
  assert.deepEqual(sent, ['123'])
  assert.equal(reads, 3)
  assert.deepEqual(
    db
      .prepare(
        "SELECT json_extract(fields,'$.source') FROM weather_entry_events WHERE event='dsh_prepare_retry' ORDER BY id",
      )
      .pluck()
      .all(),
    ['book', 'warm'],
  )
})

test('DSH exhausted timeout survives reopening, only a newly published valid BUY can recover once', async (t) => {
  const { api, db, fire, sent, publish } = fixture(t)
  const book = api.book
  let reads = 0
  api.book = async () => {
    reads++
    throw timeout()
  }
  await fire('first')
  assert.equal(reads, 4)
  assert.deepEqual(db.prepare('SELECT status,reserved,order_id FROM weather_entry_claims').get(), {
    status: 'closed',
    reserved: 0,
    order_id: null,
  })
  api.book = book
  t.mock.timers.setTime(start + 3600000)
  const reopened = new DshOrderJournal(db)
  publish('expired', -1)
  await fire('expired', reopened)
  publish('second')
  await fire(undefined, reopened)
  await fire('first', reopened)
  assert.deepEqual(sent, [])
  await Promise.all([fire('second', reopened), fire('second')])
  t.mock.timers.setTime(start + 3605000)
  publish('third')
  await fire('third')
  assert.deepEqual(sent, ['123'])
  assert.equal(db.prepare('SELECT signal_id FROM weather_entry_claims').pluck().get(), 'second')
  assert.equal(
    db.prepare("SELECT count(*) FROM weather_entry_events WHERE event='dsh_prepare_recovered'").pluck().get(),
    1,
  )
})

test('DSH never retries a submit timeout or an unknown result on a new signal', async (t) => {
  const { api, fire, publish, db } = fixture(t)
  let posts = 0
  api.fak = async () => {
    posts++
    throw timeout()
  }
  await fire('first')
  t.mock.timers.setTime(start + 5000)
  publish('second')
  await fire('second')
  assert.equal(posts, 1)
  assert.equal(db.prepare('SELECT status FROM weather_entry_claims').pluck().get(), 'unknown')
})

test('DSH old Qingdao prepare timeout can recover, any dispatch evidence or other skip stays locked', (t) => {
  const { journal, db } = fixture(t)
  journal.claim(key, 'first', '123', 0)
  const details = { stage: 'prepare', errorCategory: 'network_timeout' }
  const recover = () => journal.claimAfterTimeout(key, 'second', '123', start + 1000)
  for (const reason of ['ask_above_cap', 'ask_missing']) {
    journal.update(key, 'closed', null, { stage: 'prepare', reason })
    assert.equal(recover(), false)
  }
  journal.update(key, 'closed', 'existing', details)
  assert.equal(recover(), false)
  journal.update(key, 'closed', null, details)
  assert.equal(journal.claimAfterTimeout(key, 'second', '123', start), false)
  assert.ok(recover())
  journal.update(key, 'closed', null, details)
  journal.recordEvent(new Date().toISOString(), 'second', 'dsh_order_attempt', { cityDay: key })
  assert.equal(journal.claimAfterTimeout(key, 'third', '123', start + 2000), false)
})

test('DSH retry stops at signal expiry', async (t) => {
  const { api, fire, sent } = fixture(t)
  let reads = 0
  api.book = async () => {
    reads++
    t.mock.timers.setTime(start + 59900)
    throw timeout()
  }
  await fire('first')
  assert.equal(reads, 1)
  assert.deepEqual(sent, [])
})
