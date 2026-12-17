import test from 'node:test'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import settings from '../sports-arbitrage/trial.json'
import { conservativeLabel, roiLabel, withinLimits } from '../sports-arbitrage/filters'
import { orderCost, capPrice, marketSize } from '../sports-arbitrage/order-cost'
import { createTrial } from '../sports-arbitrage/trial'
import { priceMarket, coverageOf, type Snapshot } from '../sports-arbitrage/scan'
import { createExecution, type Prepare } from '../sports-arbitrage/execution'
import { LiveMarkets } from '../sports-arbitrage/live'
import { ExecutionTiming, depthTrace } from '../sports-arbitrage/timing'
import { createBroker } from '../sports-arbitrage/broker'
import { OrderBuilder, Side } from '@predictdotfun/sdk'
import { parseEther } from 'ethers'
import { Wallet, JsonRpcProvider, toBeHex } from 'ethers'
import { ClobClient, getContractConfig } from '@polymarket/clob-client-v2'

const config = {
  ...settings,
  maxPerGame: 3,
  maxRolling24h: 6,
  gameCooldownMs: 300000,
  globalCooldownMs: 30000,
  maxTotalUsd: 5,
  minRoiPercent: 5.12,
  minWaitMs: 3000,
  maxBookAgeMs: 2000,
  maxSkewMs: 500,
}
const feed = {
  connected: 1,
  connections: 1,
  target: 1,
  books: 1,
  updates: 1,
  retries: 0,
  last: 1,
  failures: 0,
}
function snapshot(
  at: number,
  price = 0.43,
  slug = 'nba-sas-cle-2026-12-15',
  polyAt = at,
  depth = 200,
  polyAsks = [{ price: '0.5', size: '200' }],
): Snapshot {
  const row = priceMarket(
    {
      id: 1,
      slug,
      conditionId: 'id',
      matched: true,
      linked: true,
      question: 'O/U 225.5',
      kind: '大小分',
      tokens: ['u', 'o'],
      labels: ['Under', 'Over'],
      polyFees: { rate: 0.05, exponent: 1 },
      bps: 200,
    },
    { book: { marketId: 1, updateTimestampMs: at, asks: [[price, depth]], bids: [] }, at },
    new Map([
      ['o', { at: polyAt, book: { min_order_size: '5', asset_id: 'o', timestamp: polyAt, asks: polyAsks } }],
    ]),
    at,
  )
  return {
    at,
    rows: [row],
    duration: 0,
    errors: {},
    calls: { Predict: 1, CLOB: 1, Gamma: 1 },
    coverage: { ...coverageOf([row]), complete: true, pages: 1, fetched: 1, excluded: 0, duplicates: 0 },
    live: { predict: feed, poly: feed, catalogAt: at, calculations: 1 },
  }
}
test('five dollar cap uses net shares and a new market can qualify after the same-game cooldown', () => {
  const db = new Database(':memory:')
  try {
    const a = createTrial(db, config)
    assert.equal(a(snapshot(1000)).pending, 1)
    assert.equal(a(snapshot(3000)).recent.length, 0)
    const r = a(snapshot(5000)).recent[0]
    assert.equal(r.confirmed.quote.q, 5)
    assert.equal(r.confirmed.quote.total.toFixed(5), '4.75638')
    assert.equal(r.confirmed.quote.pnl.toFixed(5), '0.24362')
    const b = createTrial(db, config)
    assert.deepEqual(b(snapshot(6000)).recent, [r])
    const other = (at: number) => {
      const s = snapshot(at)
      s.rows[0].conditionId = 'other'
      return s
    }
    assert.equal(b(other(304999)).pending, 0)
    assert.equal(b(snapshot(305000)).pending, 0)
    assert.equal(b(other(305000)).pending, 1)
    b(other(307000))
    const confirmed = b(other(309000))
    assert.equal(confirmed.recent.length, 2)
    assert.equal(confirmed.games[0].count, 2)
  } finally {
    db.close()
  }
})
test('raising the budget selects a larger eligible quote but never scales beyond book depth', () => {
  const db = new Database(':memory:')
  try {
    const a = createTrial(db, { ...config, maxTotalUsd: 10 })
    assert.equal(a(snapshot(1000, 0.42)).pending, 2)
    a(snapshot(3000, 0.42))
    const q = a(snapshot(5000, 0.42)).recent[0].confirmed.quote
    assert.equal(q.q, 10)
    assert.ok(q.total <= 10)
  } finally {
    db.close()
  }
})
test('paper trial rejects rounded-up ROI, stale or missing confirmations and invalid limits', () => {
  const db = new Database(':memory:')
  try {
    assert.throws(() => createTrial(db, { ...config, mode: 'live' }))
    assert.throws(() => createTrial(db, { ...config, maxTotalUsd: 0 }))
    assert.equal(createTrial(db, { ...config, maxTotalUsd: 4.75 })(snapshot(1000)).pending, 0)
    const a = createTrial(db, config)
    assert.equal(a(snapshot(1000, 0.43003)).pending, 0)
    assert.equal(a(snapshot(3000)).pending, 1)
    assert.equal(a(snapshot(5000, 0.43, undefined, 3000)).pending, 0)
    assert.equal(a(snapshot(7000)).recent.length, 0)
    const delayed = snapshot(9000)
    delayed.rows[0].delay = 6000
    a(delayed)
    delayed.at = 11000
    assert.equal(a(delayed).recent.length, 0)
    assert.equal(a({ ...snapshot(13000), errors: { Predict: 'gap' } }).pending, 0)
    assert.equal(a(snapshot(15000)).recent.length, 0)
  } finally {
    db.close()
  }
})

test('thin Predict depth after fee withholding excludes the larger size at confirmation', () => {
  const db = new Database(':memory:')
  try {
    const run = createTrial(db, { ...config, maxTotalUsd: 10 })
    assert.equal(run(snapshot(1000, 0.42)).pending, 2)
    run(snapshot(3000, 0.42))
    const result = run(snapshot(5000, 0.42, undefined, 5000, 10))
    assert.equal(result.recent.length, 1)
    assert.equal(result.recent[0].confirmed.quote.q, 5)
  } finally {
    db.close()
  }
})

test('when several lines qualify at once only the largest rechecked profit consumes a slot', () => {
  const db = new Database(':memory:')
  try {
    const run = createTrial(db, config)
    const lines = (at: number) => {
      const s = snapshot(at)
      s.rows.push({ ...snapshot(at, 0.42).rows[0], id: 2, conditionId: 'second', question: 'O/U 226.5' })
      return s
    }
    assert.equal(run(lines(1000)).pending, 2)
    run(lines(3000))
    const result = run(lines(5000))
    assert.equal(result.recent.length, 1)
    assert.equal(result.recent[0].confirmed.condition, 'second')
    assert.equal(run(lines(7000)).pending, 0)
  } finally {
    db.close()
  }
})

test('Predict SDK rounds gross shares up and depth sets the worst price', async () => {
  const quantityWei = marketSize(5, 200)
  assert.equal(quantityWei, parseEther('5.1021'))
  const order = OrderBuilder.make(56).getMarketOrderAmounts(
    { side: Side.BUY, quantityWei, slippageBps: BigInt(0) },
    { marketId: 1, asks: [[0.43, 100]], bids: [], updateTimestampMs: 1 },
  )
  assert.equal(order.makerAmount, parseEther('2.193903'))
  assert.equal(order.takerAmount, quantityWei)
  assert.equal(
    capPrice(
      [
        [0.52, 10],
        [0.5, 3],
      ],
      5,
    ),
    0.52,
  )
  assert.throws(() => capPrice([[0.5, 4]], 5))
  await assert.rejects(createBroker({}))
})

for (const scenario of [
  'success',
  'partial',
  'lost receipt',
  'over budget',
  'low ROI',
  'expired',
  'changed',
  'stop',
  'competition',
]) {
  test('live execution offline / ' + scenario, async (t) => {
    const db = new Database(':memory:')
    t.after(() => db.close())
    const logs: string[] = []
    t.mock.method(console, 'log', (name: string, data: string) => {
      if (name === 'sports timing') logs.push(data)
    })
    const sent: string[] = []
    const stop = new AbortController()
    const leg = (name: string) => ({
      send: async () => {
        sent.push(name)
        if (name === 'poly' && scenario === 'lost receipt') throw Error('lost')
        return name
      },
      verify: async (id: string) => id === name && !(scenario === 'partial' && name === 'predict'),
    })
    const prepare: Prepare = async () => {
      if (scenario === 'stop') stop.abort()
      return {
        expires: scenario === 'expired' ? 0 : Date.now() + 2000,
        costCap: scenario === 'over budget' ? 5.01 : scenario === 'low ROI' ? 4.9 : 4.756403,
        predictHash: 'mock',
        predict: leg('predict'),
        poly: leg('poly'),
      }
    }
    const build = () => createExecution(db, prepare, stop.signal, () => scenario !== 'changed')
    const execution = build()
    const second = build()
    const liveConfig = { ...config, mode: 'live' }
    const start = Date.now() - 4000
    for (const actor of scenario === 'competition' ? [execution, second] : [execution]) {
      const trial = createTrial(db, liveConfig, actor)
      assert.equal(trial(snapshot(start - 1000)).pending, 0)
      for (const offset of [0, 2000, 4000]) {
        const s = snapshot(start + offset)
        s.rows[0].auditReady = true
        s.errors.Gamma = 'unrelated gap'
        trial(s)
      }
    }
    if (scenario === 'changed') {
      const row = snapshot(Date.now()).rows[0]
      execution.observe({ ...row, id: 2, quotes: [] })
      execution.observe({ ...row, quotes: row.quotes.filter((q) => q.q === 5) })
      execution.observe(snapshot(Date.now(), 0.46).rows[0])
      execution.observe({ ...row, quotes: [] })
    }
    await Promise.all([execution.drain(), second.drain()])
    const submits = ['success', 'partial', 'lost receipt', 'competition'].includes(scenario)
    assert.deepEqual(sent, submits ? ['predict', 'poly'] : [])
    const review = ['partial', 'lost receipt'].includes(scenario)
    assert.equal(logs.length, scenario === 'competition' ? 2 : 1)
    const trace = logs.map((line) => JSON.parse(line)).find((r) => r.result !== 'limited')
    assert.equal(trace.result, submits ? (review ? 'review' : 'verified') : 'blocked')
    assert.ok(trace.ms.total >= trace.ms.dispatch && trace.ms.reserve >= 0)
    assert.equal(trace.stage, submits ? 'submit' : 'reserve')
    if (submits) {
      assert.ok(trace.ms.predictSendAt <= trace.ms.polySendAt)
      assert.ok(trace.ms.polySendAt <= trace.ms.predictReceiptAt)
      assert.ok(trace.ms.predictPost >= 0 && trace.ms.polyPost >= 0 && trace.ms.predictVerify >= 0)
      assert.equal(trace.legs.predict, scenario === 'partial' ? 'unknown' : 'filled')
      assert.equal(trace.legs.poly, scenario === 'lost receipt' ? 'send_error' : 'filled')
      assert.equal(trace.ms.polyVerify != null, scenario !== 'lost receipt')
    } else {
      assert.equal(trace.ms.predictSendAt, undefined)
      assert.equal(trace.ms.polySendAt, undefined)
    }
    if (scenario === 'changed') {
      assert.equal(trace.firstLoss.cause, 'limits')
      assert.ok(trace.ms.firstLossAt <= trace.ms.total)
    } else assert.equal(trace.firstLoss, undefined)
    const status = build().status()
    assert.equal(status.locked, review)
    assert.equal(status.last?.state, submits ? (review ? 'review' : 'verified') : undefined)
    assert.equal(db.prepare('SELECT * FROM live_signals').all().length, Number(submits))
    assert.equal(createTrial(db, config)(snapshot(Date.now())).recent.length, 0)
    if (submits) {
      db.prepare("UPDATE sports_execution SET state='sending'").run()
      assert.equal(build().status().locked, true)
    }
  })
}

test('book comparison walks the same share quantity across unsorted price levels', () => {
  const levels: [number, number][] = [
    [0.48, 4],
    [0.43, 2],
  ]
  assert.deepEqual(depthTrace(levels, 5, 100, 120), {
    at: 100,
    received: 120,
    needed: 5,
    best: 0.43,
    bestSize: 2,
    worst: 0.48,
    available: 6,
    avg: 0.46,
  })
  assert.equal(depthTrace(levels, 7, 100, 120).avg, null)
  assert.equal(levels[0][0], 0.48)
})

test('broker sends the two FOK payloads to offline transports and reconciles both fills', async (t) => {
  const a = Wallet.createRandom(),
    b = Wallet.createRandom()
  const env = {
    SPORTS_ARB_PREDICT_API_KEY: 'fake',
    SPORTS_ARB_PREDICT_ACCOUNT: a.address,
    SPORTS_ARB_PREDICT_PRIVATE_KEY: a.privateKey,
    SPORTS_ARB_POLY_PRIVATE_KEY: b.privateKey,
    SPORTS_ARB_POLY_FUNDER: b.address,
    SPORTS_ARB_POLY_SIGNATURE_TYPE: 'EOA',
    SPORTS_ARB_POLY_API_KEY: 'fake',
    SPORTS_ARB_POLY_API_SECRET: 'ZmFrZQ==',
    SPORTS_ARB_POLY_API_PASSPHRASE: 'fake',
  }
  const row = snapshot(Date.now()).rows[0]
  const condition = '0x' + 'a'.repeat(64)
  Object.assign(row, {
    conditionId: condition,
    protocol: 'v1',
    tokens: ['11', '12'],
    predictTokens: ['21', '22'],
    predictFlags: { isNegRisk: false, isYieldBearing: false },
    auditReady: true,
    labels: ['Under 225.5', 'Over 225.5'],
    polyOutcomes: ['Under', 'Over'],
  })
  const signal = {
    condition,
    market: 1,
    game: row.slug,
    at: Date.now(),
    question: row.question,
    predict: row.labels[0],
    poly: row.labels[1],
    quote: row.quotes.find((q) => q.q === 5)!,
  }
  const shared = { question: row.question, description: 'same rules' }
  const calls: string[] = []
  const builder = OrderBuilder.make(56)
  Object.assign(builder, {
    predictAccount: a.address,
    signer: a,
    checkApprovals: async () => {
      calls.push('approvals')
      return [{ satisfied: true }]
    },
    balanceOf: async () => parseEther('10'),
    signPredictAccountMessage: async () => 'mock',
    signTypedDataOrder: async (data: { message: object }) => ({ ...data.message, signature: 'mock' }),
  })
  t.mock.method(OrderBuilder, 'make', async () => builder)
  let cancelled = false
  let logins = 0
  let predictLag = 0
  let predictAsk = 0.43
  let polyAsk = '0.50'
  let polySize = '50'
  let onBalanceComplete = () => {}
  let posts = 0
  let sent = false,
    hash = ''
  t.mock.method(JsonRpcProvider.prototype, 'call', async () => toBeHex(parseEther(sent ? '5' : '0'), 32))
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const result = (data: unknown) => Response.json({ success: true, data })
    if (url === 'https://clob.polymarket.com/order') {
      posts++
      assert.equal(opts.method, 'POST')
      assert.equal(opts.redirect, 'error')
      const payload = JSON.parse(String(opts.body))
      assert.equal(payload.order.tokenId, '12')
      assert.equal(payload.orderType, 'FOK')
      assert.equal(payload.deferExec, false)
      assert.equal(payload.postOnly, false)
      assert.ok(new Headers(opts.headers).get('POLY_SIGNATURE'))
      return Response.json({ success: true, orderID: 'c' })
    }
    if (url.includes('gamma-api.'))
      return Response.json([
        {
          ...shared,
          version: 'v1',
          slug: row.slug,
          conditionId: condition,
          active: true,
          closed: false,
          acceptingOrders: true,
          sportsMarketType: 'totals',
          outcomes: '["Under","Over"]',
          clobTokenIds: '["11","12"]',
          feeSchedule: row.polyFees,
        },
      ])
    if (url.endsWith('auth/message')) return result({ message: 'mock' })
    if (url.endsWith('/auth')) {
      logins++
      return result({ token: 'fake' })
    }
    if (url.endsWith('markets/1')) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      calls.push('marketEnd')
      return result({
        ...shared,
        id: 1,
        categorySlug: row.slug,
        marketType: 'SPORTS_TOTALS',
        polymarketConditionIds: [condition],
        tradingStatus: 'OPEN',
        feeRateBps: 200,
        feeExponent: 1,
        isNegRisk: false,
        isYieldBearing: false,
        outcomes: row.labels.map((name, i) => ({ name, indexSet: i + 1, onChainId: row.predictTokens![i] })),
      })
    }
    if (url.endsWith('/orderbook')) {
      calls.push('book')
      return result({
        marketId: 1,
        asks: [[predictAsk, 100]],
        bids: [[0.36, 50]],
        updateTimestampMs: Date.now() - predictLag,
      })
    }
    if (url.endsWith('/orders')) {
      posts++
      const { data } = JSON.parse(String(opts.body))
      assert.equal(data.isFillOrKill, true)
      assert.equal(data.order.tokenId, '21')
      assert.equal(data.order.makerAmount, String(parseEther('2.193903')))
      sent = true
      hash = data.order.hash
      return result({ orderHash: hash, orderId: 'p' })
    }
    if (url.endsWith('/orders/' + hash))
      return result({
        order: { hash, tokenId: '21' },
        marketId: 1,
        id: 'p',
        amountFilled: cancelled ? '0' : String(parseEther('5.1021')),
        status: cancelled ? 'CANCELLED' : 'FILLED',
      })
    throw Error('unexpected request')
  })
  const sdk = ClobClient.prototype
  let crossed = false
  let swapped = false
  t.mock.method(sdk, 'getClobMarketInfo', async () => ({
    c: condition,
    t: [
      { t: '12', o: swapped ? 'Under' : 'Over' },
      { t: '11', o: swapped ? 'Over' : 'Under' },
    ],
    fd: { r: 0.05, e: 1 },
    mts: 0.01,
    ao: true,
  }))
  t.mock.method(sdk, 'getTickSize', async () => '0.01')
  t.mock.method(sdk, 'getBalanceAllowance', async () => {
    calls.push('balanceStart')
    await new Promise<void>((resolve) => setImmediate(resolve))
    calls.push('balanceEnd')
    onBalanceComplete()
    return {
      balance: '9000000',
      allowances: { [getContractConfig(137).exchangeV2]: '9000000' },
    }
  })
  t.mock.method(sdk, 'getOrderBook', async (token: string) => {
    calls.push('polyBook')
    return {
      market: condition,
      asset_id: token,
      min_order_size: '5',
      tick_size: '0.01',
      neg_risk: false,
      timestamp: String(Date.now()),
      bids: [{ price: crossed ? '0.51' : '0.49', size: '50' }],
      asks: [{ price: polyAsk, size: polySize }],
    }
  })
  t.mock.method(sdk, 'getOrder', async () => ({
    id: 'c',
    asset_id: '12',
    market: condition,
    side: 'BUY',
    status: cancelled ? 'CANCELED' : 'MATCHED',
    size_matched: cancelled ? '0.00' : '5',
    associate_trades: cancelled ? [] : ['t'],
  }))
  t.mock.method(sdk, 'getTrades', async () => [
    { id: 't', asset_id: '12', taker_order_id: 'c', side: 'BUY', status: 'CONFIRMED', size: '5' },
  ])
  const resyncs: string[] = []
  const live = new LiveMarkets(
    () => {},
    (side, token) => resyncs.push(side + '/' + token),
  )
  const at = signal.at - 50
  live.predict.set(1, {
    book: { marketId: 1, updateTimestampMs: at, asks: [[0.43, 100]], bids: [[0.36, 50]] },
    received: at + 10,
  })
  for (const [id, price] of [
    ['11', 0.32],
    ['12', 0.5],
  ] as const) {
    live.poly.books.set(id, {
      askVersion: 0,
      levels: new Map([[price, 20]]),
      timestamp: at + 1,
      received: at + 12,
      cursor: {},
    })
  }
  const prepare = await createBroker(env, live)
  await Promise.all([prepare.warmup!(), prepare.warmup!()])
  assert.equal(logins, 1)
  assert.deepEqual(calls, [])
  const timing = new ExecutionTiming(signal)
  const plan = await prepare(
    { initial: signal, confirmed: signal, config: { ...config, mode: 'live' } },
    row,
    timing,
  )
  assert.deepEqual(calls, ['book', 'polyBook', 'balanceStart', 'approvals', 'marketEnd', 'balanceEnd'])
  let log = ''
  t.mock.method(console, 'log', (name: string, data: string) => {
    if (name === 'sports timing') log = data
  })
  timing.report('prepared')
  assert.doesNotMatch(log, /fake|mock|signature|privateKey/i)
  const trace = JSON.parse(log)
  assert.deepEqual(trace.pending, [])
  assert.equal(trace.costCap, plan.costCap)
  assert.equal(trace.ws.predict.at, at)
  assert.equal(trace.ws.predict.received, at + 10)
  assert.equal(trace.ws.predict.needed, 5.1021)
  assert.equal(trace.ws.poly.needed, 5)
  assert.equal(trace.ws.poly.best, 0.5)
  assert.equal(trace.rest.poly.bestSize, 50)
  assert.ok(trace.rest.poly.received >= trace.rest.poly.at)
  assert.ok(trace.ms.checks >= Math.max(trace.ms.books, trace.ms.preflight))
  for (const name of [
    'preflight',
    'auth',
    'approvals',
    'holding',
    'predictMarket',
    'polyMarket',
    'gamma',
    'predictBalance',
    'polyBalance',
    'books',
    'predictBook',
    'polyBook',
    'reprice',
    'sign',
    'predictSign',
    'polySign',
    'polyHeaders',
  ]) {
    assert.ok(trace.ms[name] >= 0, name)
  }
  const pair = { initial: signal, confirmed: signal, config: { ...config, mode: 'live' } }
  await t.test('a price change at REST recheck reports the lost edge before signing or posting', async () => {
    const db = new Database(':memory:')
    try {
      const execution = createExecution(db, prepare, new AbortController().signal, () => true)
      predictAsk = 0.45
      execution.offer({ ...pair, config: { ...settings, mode: 'live' } }, row, () => true)
      await execution.drain()
      const blocked = JSON.parse(log)
      assert.equal(blocked.result, 'blocked')
      assert.equal(blocked.stage, 'reprice')
      assert.equal(blocked.ws.predict.avg, 0.43)
      assert.equal(blocked.rest.predict.avg, 0.45)
      assert.equal(blocked.rest.poly.avg, blocked.ws.poly.avg)
      assert.deepEqual(resyncs, [])
      const output = execFileSync(
        process.execPath,
        [new URL('../scripts/sports-arbitrage-timing.mjs', import.meta.url).pathname],
        {
          input: 'pm2 | sports timing ' + log + '\n' + 'pm2 | sports timing {\n',
          encoding: 'utf8',
        },
      )
      assert.match(output, /\+2\.00 0\.00/)
      assert.match(output, /双边价格可对照 1 · 双边发单尝试 0/)
      assert.match(output, /跳过不完整日志 1 条/)
      assert.ok(withinLimits(5, blocked.signalCap, settings))
      assert.ok(blocked.costCap <= settings.maxTotalUsd && !withinLimits(5, blocked.costCap, settings))
      assert.ok(blocked.ms.books >= 0 && blocked.ms.reprice >= 0)
      assert.equal(blocked.ms.sign, undefined)
      assert.equal(execution.status().last, undefined)
      assert.equal(posts, 0)
    } finally {
      predictAsk = 0.43
      db.close()
    }
  })
  await t.test(
    'the reverse trade compares Predict NO against the opposite Poly token on both feeds',
    async () => {
      const reverse = {
        ...signal,
        predict: signal.poly,
        poly: signal.predict,
        quote: { ...signal.quote, i: 1 },
      }
      const timing = new ExecutionTiming(reverse)
      await assert.rejects(prepare({ ...pair, confirmed: reverse }, row, timing), /最差成交价格不达标/)
      assert.equal(timing.ws?.predict.best, 0.64)
      assert.equal(timing.rest?.predict.best, 0.64)
      assert.equal(timing.ws?.poly.best, 0.32)
      assert.equal(timing.rest?.poly.best, 0.5)
      assert.equal(timing.polyResync, 'requested')
      assert.deepEqual(resyncs, ['poly/11'])
      assert.equal(live.poly.books.has('11'), false)
      assert.ok(live.poly.books.has('12'))
      assert.ok(live.predict.has(1))
      assert.equal(posts, 0)
    },
  )
  await t.test('an early REST book cannot outlive its expiry while account checks run', async (t) => {
    let now = Date.now()
    t.mock.method(Date, 'now', () => now)
    onBalanceComplete = () => {
      now += settings.maxBookAgeMs
    }
    try {
      await assert.rejects(prepare(pair, row), /盘口过期或不同步/)
      assert.equal(posts, 0)
    } finally {
      onBalanceComplete = () => {}
    }
  })
  await t.test('cent rejection keeps the actual Poly prices for comparison', async () => {
    const timing = new ExecutionTiming(signal)
    polyAsk = '0.501'
    try {
      await assert.rejects(prepare(pair, row, timing), /精确到美分/)
      assert.equal(timing.ws?.poly.worst, 0.5)
      assert.equal(timing.rest?.poly.worst, 0.501)
      assert.equal(timing.polyResync, undefined)
      assert.equal(posts, 0)
    } finally {
      polyAsk = '0.50'
    }
  })
  await t.test(
    'a new WS ask received during REST preflight survives even in the same millisecond',
    async () => {
      const timing = new ExecutionTiming(signal)
      const current = live.poly.books.get('12')!
      const ts = current.timestamp
      polyAsk = '0.61'
      onBalanceComplete = () => {
        live.onPoly({
          asset_id: '12',
          event_type: 'price_change',
          timestamp: ts,
          asks: [],
          price_changes: [{ asset_id: '12', price: '0.50', size: '25', side: 'SELL' }],
        })
      }
      try {
        await assert.rejects(prepare(pair, row, timing), /最差成交价格不达标/)
        assert.equal(timing.polyResync, 'updated')
        assert.equal(live.poly.books.get('12')?.levels.get(0.5), 25)
        assert.deepEqual(resyncs, ['poly/11'])
        assert.equal(posts, 0)
      } finally {
        polyAsk = '0.50'
        onBalanceComplete = () => {}
      }
    },
  )
  await prepare(pair, { ...row, predictFlags: undefined })
  await assert.rejects(
    prepare(pair, { ...row, predictFlags: { isNegRisk: true, isYieldBearing: false } }),
    /盘口规则、方向/,
  )
  swapped = true
  await assert.rejects(
    prepare({ initial: signal, confirmed: signal, config: { ...config, mode: 'live' } }, row),
    /盘口规则、方向/,
  )
  swapped = false
  await assert.rejects(
    prepare(
      {
        initial: signal,
        confirmed: { ...signal, poly: signal.predict },
        config: { ...config, mode: 'live' },
      },
      row,
    ),
    /盘口规则、方向/,
  )
  for (predictLag of [800, 10000]) {
    await assert.rejects(
      prepare(
        { initial: signal, confirmed: signal, config: { ...config, mode: 'live' } },
        { ...row, streamCatalogAt: Date.now() },
      ),
      /盘口过期或不同步/,
    )
  }
  predictLag = 0
  crossed = true
  await assert.rejects(
    prepare({ initial: signal, confirmed: signal, config: { ...config, mode: 'live' } }, row),
    /复查盘口交叉/,
  )
  crossed = false
  await t.test('missing REST size clears only the stale ask and records the resync in the CLI', async () => {
    const timing = new ExecutionTiming(signal)
    polySize = '4'
    try {
      await assert.rejects(prepare(pair, row, timing), /盘口深度不足/)
      assert.deepEqual(resyncs, ['poly/11', 'poly/12'])
      assert.equal(live.poly.books.has('12'), false)
      assert.equal(posts, 0)
      timing.report('blocked')
      const output = execFileSync(
        process.execPath,
        [new URL('../scripts/sports-arbitrage-timing.mjs', import.meta.url).pathname],
        { input: 'sports timing ' + log, encoding: 'utf8' },
      )
      assert.match(output, /Poly已请求重订/)
      assert.match(output, /Poly重订请求 1/)
    } finally {
      polySize = '50'
    }
  })
  assert.equal(logins, 1)
  assert.equal(plan.costCap, signal.quote.costCap)
  assert.equal(sent, false)
  assert.equal(plan.costCap.toFixed(6), '4.756403')
  for (const leg of [plan.predict, plan.poly]) assert.equal(await leg.verify(await leg.send()), true)
  assert.equal(await prepare.reconcile!(plan.context!, 'predict', null), true)
  assert.equal(await prepare.reconcile!(plan.context!, 'poly', null), false)
  assert.equal(await prepare.reconcile!(plan.context!, 'poly', 'another'), false)
  assert.equal(await prepare.reconcile!({ ...plan.context!, account: 'other' }, 'predict', 'p'), false)
  cancelled = true
  assert.equal(await prepare.reconcile!(plan.context!, 'predict', 'p'), false) // holding increased
  sent = false
  assert.equal(await prepare.reconcile!(plan.context!, 'predict', 'p'), 'empty')
  assert.equal(await prepare.reconcile!(plan.context!, 'poly', 'c'), 'empty')
})

test('shared wallet uses existing Poly credentials without changing the environment or creating keys', async (t) => {
  const a = Wallet.createRandom(),
    b = Wallet.createRandom()
  const env = Object.freeze({
    PREDICT_FUN_API_KEY: 'fake',
    PREDICT_FUN_ACCOUNT: a.address,
    PREDICT_FUN_PRIVATE_KEY: a.privateKey,
    POLYMARKET_PRIVATE_KEY: b.privateKey,
    POLYMARKET_WALLET_ADDRESS: b.address,
    POLYMARKET_SIGNATURE_TYPE: 'EOA',
  })
  const derive = t.mock.method(ClobClient.prototype, 'deriveApiKey', async () => ({
    key: 'fake',
    secret: 'fake',
    passphrase: 'fake',
  }))
  const create = t.mock.method(ClobClient.prototype, 'createApiKey', async () => {
    throw Error('unexpected creation')
  })
  assert.equal(typeof (await createBroker(env)), 'function')
  assert.equal(derive.mock.callCount(), 1)
  await assert.rejects(createBroker({ ...env, POLYMARKET_API_KEY: 'incomplete' }), /POLYMARKET_API_SECRET/)
  await assert.rejects(
    createBroker({ ...env, SPORTS_ARB_POLY_PRIVATE_KEY: a.privateKey }),
    /SPORTS_ARB_POLY_FUNDER/,
  )
  assert.equal(
    typeof (await createBroker({
      ...env,
      POLYMARKET_API_KEY: 'a',
      POLYMARKET_API_SECRET: 'b',
      POLYMARKET_API_PASSPHRASE: 'c',
    })),
    'function',
  )
  assert.equal(derive.mock.callCount(), 1)
  derive.mock.mockImplementation(async () => {
    throw new Error('sensitive SDK details')
  })
  await assert.rejects(createBroker(env), /凭据派生失败/)
  assert.equal(create.mock.callCount(), 0)
})

test('the depth estimate stays visible but a multi-level cap blocks both paper and live before prepare', async (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  let prepares = 0
  const execution = createExecution(
    db,
    async () => {
      prepares++
      throw Error('unexpected prepare')
    },
    new AbortController().signal,
    () => true,
  )
  const live = createTrial(db, { ...config, mode: 'live' }, execution)
  const paper = createTrial(db, config)
  for (const at of [1000, 2500, 4000, 6000]) {
    const s = snapshot(at, 0.43, undefined, at, 200, [
      { price: '0.49', size: '4' },
      { price: '0.51', size: '6' },
    ])
    const row = s.rows[0]
    row.auditReady = true
    const q = row.quotes[0]
    assert.equal(roiLabel(q), '+5.79%')
    assert.equal(q.costCap?.toFixed(6), '4.806383')
    assert.equal(conservativeLabel(q), '+4.0283%')
    assert.equal(paper(s).pending, 0)
    live.update(s, row)
    assert.equal(live.report(s).pending, 0)
  }
  await execution.drain()
  assert.equal(prepares, 0)
  assert.equal(execution.status().last, undefined)
  assert.equal(db.prepare('SELECT * FROM paper_signals').all().length, 0)
})

test('SDK gross rounding, minimum amounts, cent precision and missing historical caps fail closed', () => {
  const [five, ten] = snapshot(1000).rows[0].quotes
  const limits = { ...config, maxTotalUsd: 10 }
  assert.equal(conservativeLabel(five), '+5.1215%')
  assert.equal(conservativeLabel(ten), '+5.1177%')
  assert.equal(withinLimits(5, five.costCap, limits), true)
  assert.equal(withinLimits(10, ten.costCap, limits), false)
  assert.equal(withinLimits(5, undefined, limits), false)
  assert.equal(conservativeLabel({ q: 5 }), '—')
  assert.throws(() => orderCost(5, 200, 0.05, [[0.43, 100]], [[0.491, 5]]), /美分/)
  assert.throws(() => orderCost(5, 200, 0.05, [[0.43, 100]], [[0.1, 5]]), /最小金额/)
  assert.throws(() => orderCost(5, 200, 0.05, [[0.43, 5.10205]], [[0.49, 5]]), /深度/)
  assert.equal(
    orderCost(
      5,
      200,
      0.05,
      [
        [0.43, 4],
        [0.44, 8],
      ],
      [[0.49, 5]],
    ).amounts.makerAmount,
    parseEther('2.244924'),
  )
})

test('per-market events preserve independent waits, revoke a lost edge, and submit between reports', (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  const trial = createTrial(db, config)
  function update(at: number, id: number, price = 0.43) {
    const s = snapshot(at, price)
    const row = { ...s.rows[0], id, conditionId: 'market' + id }
    trial.update(s, row)
  }
  const report = snapshot(1000)
  assert.equal(trial.report(report).pending, 0)
  update(1100, 1)
  update(1150, 2)
  update(2000, 1, 0.49)
  update(3000, 1)
  update(3100, 2)
  update(4100, 1)
  assert.equal(db.prepare('SELECT * FROM paper_signals').all().length, 0)
  update(4150, 2)
  assert.deepEqual(db.prepare('SELECT condition,at FROM paper_signals').all(), [
    { condition: 'market2', at: 4150 },
  ])
})

for (const mode of ['empty', 'one-sided', 'recover', 'no receipt']) {
  test('durable read-only reconciliation / ' + mode, async (t) => {
    const db = new Database(':memory:')
    t.after(() => db.close())
    let sends = 0,
      reads = 0
    const prepare: Prepare = async (pair) => ({
      expires: Date.now() + 3000,
      costCap: 4.756403,
      predictHash: 'hash',
      context: {
        market: 1,
        condition: pair.confirmed.condition,
        hash: 'hash',
        account: 'a',
        funder: 'b',
        q: 5,
        ctf: 'c',
        token: '12',
        pid: '21',
        gross: '51',
        prior: '0',
      },
      predict: {
        send: async () => {
          sends++
          return 'p'
        },
        verify: async () => (mode === 'empty' ? 'empty' : true),
      },
      poly: {
        send: async () => {
          sends++
          if (mode === 'no receipt') throw Error('lost')
          return 'c'
        },
        verify: async () => (mode === 'empty' || mode === 'one-sided' ? 'empty' : false),
      },
    })
    prepare.reconcile = async (ctx, side, id) => {
      reads++
      return ctx.hash === 'hash' && side === 'poly' && id === 'c'
    }
    const build = () => createExecution(db, prepare, new AbortController().signal, () => true)
    const first = build()
    const trial = createTrial(db, { ...config, mode: 'live' }, first)
    const now = Date.now()
    for (const at of [now - 4000, now - 2000, now]) {
      const s = snapshot(at)
      s.rows[0].auditReady = true
      trial.update(s, s.rows[0])
    }
    await first.drain()
    assert.equal(first.status().locked, mode !== 'empty')
    if (mode === 'recover') db.prepare("UPDATE sports_execution SET state='sending'").run()
    const restarted = build()
    restarted.recheck()
    restarted.recheck()
    await restarted.drain()
    const result = restarted.status()
    assert.equal(result.last?.state, mode === 'recover' ? 'verified' : mode === 'empty' ? 'empty' : 'review')
    assert.equal(result.locked, mode === 'one-sided' || mode === 'no receipt')
    assert.equal(reads, mode === 'recover' || mode === 'no receipt' ? 1 : 0)
    assert.equal(sends, 2)
    assert.equal(db.prepare('SELECT * FROM live_signals').all().length, 1)
  })
}
test('existing execution locks survive migration without inventing missing receipts', async (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  db.exec(
    "CREATE TABLE sports_execution(condition TEXT PRIMARY KEY,at INTEGER,state TEXT,costCap REAL,predictHash TEXT,predictId TEXT,polyId TEXT,predictOk INTEGER,polyOk INTEGER); INSERT INTO sports_execution VALUES('old',1,'review',4,'h',null,null,0,0)",
  )
  const execution = createExecution(
    db,
    async () => {
      throw Error('unexpected')
    },
    new AbortController().signal,
    () => true,
  )
  execution.recheck()
  await execution.drain()
  assert.equal(execution.status().last?.condition, 'old')
  assert.equal(execution.status().locked, true)
})

test('an unrelated WS outage allows immediate live preflight, never a timer submission or an unchecked order', async (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  let checks = 0,
    sends = 0
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  const leg = {
    send: async () => {
      sends++
      return 'id'
    },
    verify: async () => true,
  }
  const execution = createExecution(
    db,
    async () => {
      checks++
      return { predict: leg, poly: leg, predictHash: 'mock', costCap: 4.756403, expires: now + 2000 }
    },
    new AbortController().signal,
    () => false,
  )
  const trial = createTrial(db, { ...config, mode: 'live' }, execution)
  const update = () => {
    const s = snapshot(now)
    s.live!.poly = { ...feed, connections: 10, connected: 9 }
    const row = s.rows[0]
    row.streamCatalogAt = now - 10000
    row.auditReady = true
    row.bookTimes!.predict = now - 10000
    row.exchangeTimes!.predict = now - 10000
    trial.report(s)
    trial.update(s, row)
    return s
  }
  const s = update()
  assert.equal(checks, 1)
  await execution.drain()
  now += 100
  update()
  await execution.drain()
  assert.equal(checks, 1)
  now += config.minWaitMs
  trial.report(s)
  assert.equal(checks, 1)
  update()
  await execution.drain()
  assert.equal(checks, 2)
  assert.equal(sends, 0)
  assert.equal(db.prepare('SELECT * FROM live_signals').all().length, 0)
})
