import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_PRICE_RULES, findMiddlePairs, quoteMiddlePair, type OrderBook, type SportsEvent, type SportsMarket } from '../sports-middle/core'
import { preparePairOrders, prepareUnwind, reconcilePairFills } from '../sports-middle/execution'
import { executeLivePair } from '../sports-middle/live'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function market(id: string, type: 'totals' | 'spreads', line: number, outcomes: [string, string]): SportsMarket {
  const lineSlug = Math.abs(line).toFixed(1).replace('.', 'pt')
  const slug = type === 'totals' ? `test-game-total-${lineSlug}`
    : `test-game-spread-${outcomes[0] === 'Denver' ? 'away' : 'home'}-${lineSlug}`
  return { id, conditionId: `condition-${id}`, slug, question: `Market ${id}`, sportsMarketType: type, line,
    outcomes: JSON.stringify(outcomes), clobTokenIds: JSON.stringify([`${id}-0`, `${id}-1`]),
    active: true, closed: false, acceptingOrders: true }
}

function event(markets: SportsMarket[]): SportsEvent {
  return { id: 'game-1', slug: 'test-game', markets }
}

function book(price: number, size = 10): OrderBook {
  return { min_order_size: '5', asks: [{ price: String(price), size: String(size) }] }
}

test('totals pair buys Over at lower line and Under at upper line', () => {
  const pairs = findMiddlePairs(event([
    market('lo', 'totals', 42.5, ['Over', 'Under']),
    market('hi', 'totals', 43.5, ['Over', 'Under']),
  ]))
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0].middle, 43)
  assert.deepEqual(pairs[0].middleRange, [43, 43])
  assert.deepEqual(pairs[0].legs.map(x => x.tokenId), ['lo-0', 'hi-1'])
})

test('spread pair buys shallow favorite and deep underdog outcome', () => {
  const pairs = findMiddlePairs(event([
    market('lo', 'spreads', -2.5, ['LA', 'Denver']),
    market('hi', 'spreads', -3.5, ['LA', 'Denver']),
    market('other', 'spreads', -3.5, ['Denver', 'LA']),
  ]))
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0].middle, 3)
  assert.equal(pairs[0].subject, 'LA')
  assert.deepEqual(pairs[0].legs.map(x => x.tokenId), ['lo-0', 'hi-1'])
})

test('includes wider middle ranges while rejecting crossed spread outcomes', () => {
  const pairs = findMiddlePairs(event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 44.5, ['Over', 'Under']),
    market('c', 'spreads', -2.5, ['LA', 'Denver']),
    market('d', 'spreads', -3.5, ['LA', 'Another']),
  ]))
  assert.equal(pairs.length, 1)
  assert.deepEqual(pairs[0].middleRange, [43, 44])
  assert.deepEqual(pairs[0].legs.map(leg => leg.marketId), ['a', 'b'])
})

test('six totals and two separate spread ladders produce seventeen logical pairs', () => {
  const totals = [217.5, 219.5, 220.5, 221.5, 222.5, 223.5]
    .map((line, index) => market(`total-${index}`, 'totals', line, ['Over', 'Under']))
  const home = [-1.5, -2.5].map((line, index) => market(`home-${index}`, 'spreads', line, ['LA', 'Denver']))
  const away = [-0.5, -3.5].map((line, index) => market(`away-${index}`, 'spreads', line, ['Denver', 'LA']))
  const pairs = findMiddlePairs(event([...totals, ...home, ...away]))
  assert.equal(pairs.filter(pair => pair.kind === 'total').length, 15)
  assert.equal(pairs.filter(pair => pair.kind === 'spread').length, 2)
  assert.deepEqual(pairs.find(pair => pair.legs[0].marketId === 'away-0')?.middleRange, [1, 3])
  assert.equal(new Set(pairs.map(pair => pair.id)).size, 17)
})

test('never pairs outcomes from the same market or different spread families', () => {
  const lower = market('a', 'totals', 2.5, ['Over', 'Under'])
  const upper = market('a', 'totals', 3.5, ['Over', 'Under'])
  assert.deepEqual(findMiddlePairs(event([lower, upper])), [])
  const a = market('b', 'spreads', -2.5, ['LA', 'Denver'])
  const b = market('c', 'spreads', -3.5, ['LA', 'Denver'])
  b.slug = b.slug.replace('-spread-home-', '-spread-away-')
  assert.deepEqual(findMiddlePairs(event([a, b])), [])
})

test('104-cent cap includes sports taker fees and both legs must stay in band', () => {
  const pair = findMiddlePairs(event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 43.5, ['Over', 'Under']),
  ]))[0]
  const books = new Map<string, OrderBook>([['a-0', book(.48)], ['b-1', book(.54)]])
  assert.equal(quoteMiddlePair(pair, books), null) // 102¢ quoted, about 104.49¢ all-in
  books.set('b-1', book(.53))
  const quote = quoteMiddlePair(pair, books)
  assert.ok(quote)
  assert.equal(quote.preferred, true)
  assert.ok(quote.allInCost < 1.04)
  books.set('a-0', book(.39))
  assert.equal(quoteMiddlePair(pair, books), null)
})

test('uses five-share book depth and refuses an expensive second level', () => {
  const pair = findMiddlePairs(event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 43.5, ['Over', 'Under']),
  ]))[0]
  const books = new Map<string, OrderBook>([
    ['a-0', { min_order_size: '5', asks: [{ price: '.47', size: '2' }, { price: '.65', size: '20' }] }],
    ['b-1', book(.53)],
  ])
  assert.equal(quoteMiddlePair(pair, books, DEFAULT_PRICE_RULES), null)
})

test('rejects a cheap VWAP when FAK leg caps could exceed 104 cents', () => {
  const pair = findMiddlePairs(event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 43.5, ['Over', 'Under']),
  ]))[0]
  const books = new Map<string, OrderBook>([
    ['a-0', { min_order_size: '5', asks: [{ price: '.45', size: '4' }, { price: '.64', size: '1' }] }],
    ['b-1', book(.50)],
  ])
  assert.equal(quoteMiddlePair(pair, books), null)
})

test('execution plan locks the selected tokens and refuses changed or stale markets', () => {
  const current = event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 43.5, ['Over', 'Under']),
  ])
  const selected = findMiddlePairs(current)[0]
  const books = new Map<string, OrderBook>([['a-0', book(.48)], ['b-1', book(.53)]])
  const plan = preparePairOrders(selected, current, books, DEFAULT_PRICE_RULES, 10_000, 10_100)
  assert.ok(plan)
  assert.deepEqual(plan.legs.map(leg => [leg.tokenId, leg.outcome, leg.maxPrice]),
    [['a-0', 'Over', .48], ['b-1', 'Under', .53]])
  assert.ok(plan.maxAllInCost <= 1.04)
  assert.equal(preparePairOrders(selected, current, books, DEFAULT_PRICE_RULES, 10_000, 12_001), null)
  current.markets[1].clobTokenIds = JSON.stringify(['new-over', 'new-under'])
  assert.equal(preparePairOrders(selected, current, books, DEFAULT_PRICE_RULES, 10_000, 10_100), null)
  current.markets[1].clobTokenIds = JSON.stringify(['b-0', 'b-1'])
  current.markets[1].conditionId = 'changed-condition'
  assert.equal(preparePairOrders(selected, current, books, DEFAULT_PRICE_RULES, 10_000, 10_100), null)
})

test('a single FAK fill is never reported as a completed pair', () => {
  assert.deepEqual(reconcilePairFills(5, [5, 0]),
    { status: 'partial', filledShares: [5, 0], unmatchedShares: 5 })
  assert.deepEqual(reconcilePairFills(5, [5, 5]),
    { status: 'complete', filledShares: [5, 5], unmatchedShares: 0 })
})

test('unwind sells only unmatched shares and refuses excess loss or thin bids', () => {
  const current = event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 43.5, ['Over', 'Under']),
  ])
  const pair = findMiddlePairs(current)[0]
  const books = new Map<string, OrderBook>([['a-0', book(.48)], ['b-1', book(.53)]])
  const plan = preparePairOrders(pair, current, books, DEFAULT_PRICE_RULES, 10_000, 10_100)!
  books.set('a-0', { min_order_size: '1', bids: [{ price: '.47', size: '3' }] })
  assert.equal(prepareUnwind(plan, [5, 3], [.49248, .542455], books, .04, .05)?.shares, 2)
  assert.equal(prepareUnwind(plan, [5, 0], [.49248, .542455], books, .04, .05), null)
  books.set('a-0', { min_order_size: '1', bids: [{ price: '.43', size: '10' }] })
  assert.equal(prepareUnwind(plan, [5, 0], [.49248, .542455], books, .04, .05), null)
})

test('live adapter signs two exact-share FAKs and exits a single filled leg', async () => {
  const current = event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 43.5, ['Over', 'Under']),
  ])
  const pair = findMiddlePairs(current)[0]
  const books = new Map<string, OrderBook>([['a-0', book(.48)], ['b-1', book(.53)]])
  const now = Date.now()
  const plan = preparePairOrders(pair, current, books, DEFAULT_PRICE_RULES, now, now)!
  const signed: Array<{ tokenID: string; size: number; side: string }> = []
  const client = {
    createOrder: async (order: { tokenID: string; size: number; side: string }) => { signed.push(order); return order },
    postOrders: async () => [{ success: true, orderID: 'buy-a' }, { success: false, errorMsg: 'FAK had no liquidity' }],
    getOrder: async (id: string) => ({ status: 'MATCHED', size_matched: '5', original_size: '5', id }),
    getClobMarketInfo: async (conditionId: string) => ({ c: conditionId, t: [
      { t: `${conditionId.slice(10)}-0`, o: 'Over' }, { t: `${conditionId.slice(10)}-1`, o: 'Under' },
    ] }),
    getTrades: async () => [],
    getOrderBook: async () => ({ min_order_size: '1', bids: [{ price: '.47', size: '5' }] }),
    postOrder: async () => ({ success: true, orderID: 'sell-a' }),
  }
  const ledger = join(mkdtempSync(join(tmpdir(), 'sports-middle-')), 'pair.json')
  const result = await executeLivePair(plan, client as never, ledger, .04)
  assert.equal(result.status, 'unwound')
  assert.deepEqual(signed.slice(0, 2).map(order => [order.tokenID, order.size]), [['a-0', 5], ['b-1', 5]])
  assert.equal(signed[2].size, 5)
  assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).status, 'unwound')
})

function liveFixture() {
  const current = event([market('a', 'totals', 42.5, ['Over', 'Under']), market('b', 'totals', 43.5, ['Over', 'Under'])])
  const pair = findMiddlePairs(current)[0]
  const books = new Map<string, OrderBook>([['a-0', book(.48)], ['b-1', book(.53)]])
  const now = Date.now()
  return { plan: preparePairOrders(pair, current, books, DEFAULT_PRICE_RULES, now, now)!,
    ledger: join(mkdtempSync(join(tmpdir(), 'sports-middle-')), 'pair.json') }
}

function verifiedClient(overrides: Record<string, unknown> = {}) {
  return {
    getClobMarketInfo: async (conditionId: string) => ({ c: conditionId, t: [
      { t: `${conditionId.slice(10)}-0`, o: 'Over' }, { t: `${conditionId.slice(10)}-1`, o: 'Under' },
    ] }),
    createOrder: async (order: unknown) => order,
    postOrders: async () => [{ success: true, orderID: 'buy-a' }, { success: false, errorMsg: 'FAK had no liquidity' }],
    getOrder: async () => ({ status: 'ORDER_STATUS_CANCELED_MARKET_RESOLVED', size_matched: '2500000', original_size: '5000000' }),
    getOrderBook: async () => ({ min_order_size: '1', bids: [{ price: '.47', size: '5' }] }),
    postOrder: async () => ({ success: true, orderID: 'sell-a' }),
    getTrades: async () => [],
    ...overrides,
  }
}

test('market-resolved partial fill is recognized and unmatched shares are sold', async () => {
  const { plan, ledger } = liveFixture()
  const sizes: number[] = []
  const client = verifiedClient({
    createOrder: async (order: { size: number }) => { sizes.push(order.size); return order },
    getOrder: async (id: string) => id === 'sell-a'
      ? { status: 'MATCHED', size_matched: '2.5', original_size: '2.5' }
      : { status: 'ORDER_STATUS_CANCELED_MARKET_RESOLVED', size_matched: '2500000', original_size: '5000000' },
  })
  const result = await executeLivePair(plan, client as never, ledger, .04)
  assert.equal(result.status, 'unwound')
  assert.deepEqual(sizes, [5, 5, 2.5])
})

test('token/outcome reversal blocks signing and submission', async () => {
  const { plan, ledger } = liveFixture()
  let signed = false
  const client = verifiedClient({
    getClobMarketInfo: async (conditionId: string) => ({ c: conditionId, t: [
      { t: `${conditionId.slice(10)}-0`, o: 'Under' }, { t: `${conditionId.slice(10)}-1`, o: 'Over' },
    ] }),
    createOrder: async () => { signed = true },
  })
  await assert.rejects(executeLivePair(plan, client as never, ledger, .04), /token\/outcome mismatch/)
  assert.equal(signed, false)
  assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).submitted, false)
})

test('mismatched fill units fail closed as unknown', async () => {
  const { plan, ledger } = liveFixture()
  const client = verifiedClient({ getOrder: async () => ({ status: 'MATCHED', size_matched: '2500000', original_size: '5' }) })
  await assert.rejects(executeLivePair(plan, client as never, ledger, .04), /Invalid confirmed fill or unit/)
  assert.equal(JSON.parse(readFileSync(ledger, 'utf8')).status, 'unknown')
})

test('ambiguous batch response triggers trade lookup and stays unknown', async () => {
  const { plan, ledger } = liveFixture()
  const client = verifiedClient({
    postOrders: async () => [{ success: true, tradeIDs: ['trade-1'] }, { success: false, errorMsg: 'FAK had no liquidity' }],
    getTrades: async ({ asset_id }: { asset_id: string }) => asset_id === 'a-0'
      ? [{ id: 'trade-1', asset_id, taker_order_id: 'lost-order', side: 'BUY', trader_side: 'TAKER',
        size: '5', match_time: String(Math.floor(Date.now() / 1000)) }] : [],
  })
  await assert.rejects(executeLivePair(plan, client as never, ledger, .04), /Ambiguous CLOB batch response/)
  const saved = JSON.parse(readFileSync(ledger, 'utf8'))
  assert.equal(saved.status, 'unknown')
  assert.equal(saved.possibleTrades[0].id, 'trade-1')
})

test('transport failure after submission triggers trade lookup and stays unknown', async () => {
  const { plan, ledger } = liveFixture()
  let lookups = 0
  const client = verifiedClient({
    postOrders: async () => { throw new Error('connection lost') },
    getTrades: async () => { lookups++; return [] },
  })
  await assert.rejects(executeLivePair(plan, client as never, ledger, .04), /connection lost/)
  const saved = JSON.parse(readFileSync(ledger, 'utf8'))
  assert.equal(saved.status, 'unknown')
  assert.equal(saved.submitted, true)
  assert.equal(lookups, 2)
})

test('charges once per consumed level and prices the cap for all five shares', () => {
  const pair = findMiddlePairs(event([
    market('a', 'totals', 42.5, ['Over', 'Under']),
    market('b', 'totals', 43.5, ['Over', 'Under']),
  ]))[0]
  const books = new Map<string, OrderBook>([
    ['a-0', { asks: [{ price: '.46', size: '4' }, { price: '.48', size: '1' }] }],
    ['b-1', book(.53)],
  ])
  const quote = quoteMiddlePair(pair, books)!
  assert.deepEqual(quote.legs[0].levels.map(level => level.feeUsd), [.04968, .01248])
  assert.equal(quote.legs[1].levels[0].feeUsd, .06228)
  assert.equal(quote.legs[0].fees.source, 'default')
  assert.ok(Math.abs(quote.allInCost * 5 - 5.09444) < 1e-9)
  assert.ok(Math.abs(quote.cappedAllInCost * 5 - 5.17468) < 1e-9)
})

test('uses each market fee schedule independently and rejects invalid rates', () => {
  const a = market('a', 'totals', 42.5, ['Over', 'Under'])
  const b = market('b', 'totals', 43.5, ['Over', 'Under'])
  a.feesEnabled = false
  b.feesEnabled = true
  b.feeSchedule = { rate: '0.02', exponent: 2, takerOnly: true }
  const books = new Map([['a-0', book(.50)], ['b-1', book(.50)]])
  const quote = () => quoteMiddlePair(findMiddlePairs(event([a, b]))[0], books)
  const result = quote()!
  assert.deepEqual(result.legs.map(leg => leg.levels[0].feeUsd), [0, .00625])
  assert.equal(result.cappedAllInCost, result.allInCost)
  b.feeSchedule.rate = 'invalid'
  assert.equal(quote(), null)
})
