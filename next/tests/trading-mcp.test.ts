import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { createMcpHttpServer } from '../mcp/http'
import { fetchClobOrderBook } from '../services/polymarket/order-book'
import { TradingBackend, TradingToolError } from '../trading-mcp/backend'
import { createTradingServer } from '../trading-mcp/server'

type AuditRecord = {
  client_order_id: string
  action: 'FAK_BUY' | 'FAK_SELL' | 'GTD_BUY' | 'GTD_SELL'
  token_id: string
  parameters_json: string
  status: 'PENDING' | 'SUBMITTED' | 'REJECTED' | 'UNKNOWN'
  order_id: string | null
  response_json: string | null
  error_code: string | null
  error_message: string | null
  created_at: string
  updated_at: string
}

class MemoryAudit {
  private readonly records = new Map<string, AuditRecord>()
  claim(input: { clientOrderId: string; action: AuditRecord['action']; tokenId: string; parametersJson: string }) {
    const existing = this.records.get(input.clientOrderId)
    if (existing) {
      if (existing.action !== input.action || existing.token_id !== input.tokenId || existing.parameters_json !== input.parametersJson) {
        throw new Error('clientOrderId 已用于不同订单；不得复用。')
      }
      return { isNew: false, record: existing }
    }
    const now = new Date().toISOString()
    const record: AuditRecord = {
      client_order_id: input.clientOrderId, action: input.action, token_id: input.tokenId, parameters_json: input.parametersJson,
      status: 'PENDING', order_id: null, response_json: null, error_code: null, error_message: null, created_at: now, updated_at: now,
    }
    this.records.set(input.clientOrderId, record)
    return { isNew: true, record }
  }
  markSubmitted(clientOrderId: string, input: { orderId: string; responseJson: string }) {
    const record = this.records.get(clientOrderId)!
    record.status = 'SUBMITTED'; record.order_id = input.orderId; record.response_json = input.responseJson; record.updated_at = new Date().toISOString()
  }
  markFailure(clientOrderId: string, input: { status: 'REJECTED' | 'UNKNOWN'; code: string; message: string }) {
    const record = this.records.get(clientOrderId)!
    record.status = input.status; record.error_code = input.code; record.error_message = input.message; record.updated_at = new Date().toISOString()
  }
}

type FakeExecution = {
  placeFakBuy(input: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }): Promise<unknown>
  placeFakSell(input: { tokenId: string; shares: number; minPrice: number }): Promise<unknown>
  placeGtdBuy(input: { tokenId: string; price: number; size: number; expiration: number; postOnly?: boolean }): Promise<unknown>
  placeGtdSell(input: { tokenId: string; price: number; size: number; expiration: number; postOnly?: boolean }): Promise<unknown>
  fetchOrder(input: { orderId: string }): Promise<unknown>
  reconcileOrder(input: { orderId: string; tokenId: string; attempts?: number; requestedShares?: number }): Promise<unknown>
  auditToken(input: { tokenId: string }): Promise<unknown>
  cancelOrder(input: { orderId: string }): Promise<unknown>
  cancelTokenOrders(input: { tokenId: string }): Promise<unknown>
}

function fakeExecution(): FakeExecution {
  return {
    placeFakBuy: async () => ({ orderId: 'buy-1' }),
    placeFakSell: async () => ({ orderId: 'sell-1' }),
    placeGtdBuy: async () => ({ orderId: 'gtd-buy-1' }),
    placeGtdSell: async () => ({ orderId: 'gtd-sell-1' }),
    fetchOrder: async () => ({ id: 'order-1' }),
    reconcileOrder: async () => ({ terminal: true }),
    auditToken: async () => ({ openOrders: [] }),
    cancelOrder: async () => ({ canceled: ['order-1'] }),
    cancelTokenOrders: async () => ({ canceled: ['order-1'] }),
  }
}

function enabledEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test', HERMES_TRADING_ENABLED: 'true', HERMES_TRADING_MAX_ORDER_USD: '10', HERMES_TRADING_MAX_SELL_SHARES: '20',
    POLYMARKET_WALLET_ADDRESS: '0x1111111111111111111111111111111111111111',
  } as NodeJS.ProcessEnv
}

test('disabled trading fails before an order is claimed or submitted', async () => {
  let calls = 0
  const execution = fakeExecution()
  execution.placeFakBuy = async () => { calls++; return { orderId: 'unexpected' } }
  const backend = new TradingBackend(new MemoryAudit(), execution, { NODE_ENV: 'test' } as NodeJS.ProcessEnv, async () => [])
  await assert.rejects(
    backend.fakBuy({ clientOrderId: 'order-0001', tokenId: 'asset', amountUsd: 1, maxSpendUsd: 1, maxPrice: .5 }),
    (error: unknown) => error instanceof TradingToolError && error.code === 'TRADING_DISABLED',
  )
  assert.equal(calls, 0)
})

test('FAK uses the signed cap, writes one audit claim, and replays without a second submit', async () => {
  const submitted: unknown[] = []
  const execution = fakeExecution()
  execution.placeFakBuy = async (input) => { submitted.push(input); return { orderId: 'buy-123' } }
  const backend = new TradingBackend(new MemoryAudit(), execution, enabledEnvironment(), async () => [])
  const input = { clientOrderId: 'weather-20260919-001', tokenId: 'asset-yes', amountUsd: 2, maxSpendUsd: 2.1, maxPrice: .67 }
  const first = await backend.fakBuy(input)
  const second = await backend.fakBuy(input)
  assert.equal(first.orderId, 'buy-123')
  assert.equal(first.replayed, false)
  assert.equal(second.replayed, true)
  assert.equal(second.externalSubmission, 'not_repeated')
  assert.deepEqual(submitted, [{ tokenId: 'asset-yes', amount: 2, maxSpend: 2.1, maxPrice: .67 }])
})

test('a CLOB rejection and an ambiguous transport failure both lock the client order id', async () => {
  const execution = fakeExecution()
  let calls = 0
  execution.placeFakSell = async () => {
    calls++
    const error = new Error('no matching order') as Error & { status: number }
    error.status = 400
    throw error
  }
  const backend = new TradingBackend(new MemoryAudit(), execution, enabledEnvironment(), async () => [])
  const input = { clientOrderId: 'sell-20260919-001', tokenId: 'asset-no', shares: 3, minPrice: .4 }
  await assert.rejects(backend.fakSell(input), (error: unknown) => error instanceof TradingToolError && error.code === 'ORDER_REJECTED')
  const replay = await backend.fakSell(input)
  assert.equal(replay.auditStatus, 'REJECTED')
  assert.equal(replay.replayed, true)
  assert.equal(calls, 1)

  execution.placeFakSell = async () => { calls++; throw new Error('connection reset') }
  const unknown = { ...input, clientOrderId: 'sell-20260919-002' }
  await assert.rejects(backend.fakSell(unknown), (error: unknown) => error instanceof TradingToolError && error.code === 'ORDER_SUBMISSION_UNKNOWN')
  assert.equal((await backend.fakSell(unknown)).auditStatus, 'UNKNOWN')
  assert.equal(calls, 2)
})

test('GTD chooses the requested side and enforces live risk limits and lifetime', async () => {
  const execution = fakeExecution()
  const sells: unknown[] = []
  execution.placeGtdSell = async (input) => { sells.push(input); return { orderId: 'gtd-sell-42' } }
  const backend = new TradingBackend(new MemoryAudit(), execution, enabledEnvironment(), async () => [])
  const expiration = Math.floor(Date.now() / 1000) + 600
  const response = await backend.gtd({ clientOrderId: 'gtd-20260919-001', side: 'SELL', tokenId: 'asset-no', price: .72, size: 4, expiration, postOnly: true })
  assert.equal(response.orderId, 'gtd-sell-42')
  assert.deepEqual(sells, [{ tokenId: 'asset-no', price: .72, size: 4, expiration, postOnly: true }])
  await assert.rejects(
    backend.gtd({ clientOrderId: 'gtd-20260919-002', side: 'BUY', tokenId: 'asset-yes', price: .8, size: 20, expiration, postOnly: false }),
    (error: unknown) => error instanceof TradingToolError && error.code === 'ORDER_LIMIT_EXCEEDED',
  )
})

const bookNow = Date.UTC(2026, 10, 22, 1)
const bookFixture = {
  asset_id: '123', market: '0xmarket', timestamp: String(bookNow - 2_000),
  bids: [{ price: '0.41', size: '20' }, { price: '0.45', size: '100' }],
  asks: [{ price: '0.48', size: '15' }, { price: '0.46', size: '25' }],
  min_order_size: '5', tick_size: '0.01',
}

test('CLOB book isolates the token and preserves empty, truncated and stale depth', async () => {
  const fetcher: typeof fetch = async (url, options) => {
    assert.equal(String(url), 'https://clob.polymarket.com/book?token_id=123')
    assert.equal(options?.cache, 'no-store')
    return Response.json(bookFixture)
  }
  const result = await fetchClobOrderBook('123', 1, fetcher, () => bookNow)
  assert.deepEqual(result.bids, [{ price: .45, size: 100 }])
  assert.deepEqual(result.bestAsk, { price: .46, size: 25 })
  assert.equal(result.totalAskLevels, 2)
  assert.equal(result.ageMs, 2_000)
  assert.equal(result.freshness, 'recent')
  assert.equal(result.minOrderSize, 5)

  const empty = await fetchClobOrderBook('123', 3,
    async () => Response.json({ ...bookFixture, asks: [], timestamp: String(bookNow / 1000 - 20) }), () => bookNow)
  assert.equal(empty.bestAsk, null)
  assert.equal(empty.freshness, 'stale')
  await assert.rejects(fetchClobOrderBook('123', 3,
    async () => Response.json({ ...bookFixture, asset_id: '456' }), () => bookNow), { code: 'CLOB_BOOK_INVALID' })
  await assert.rejects(fetchClobOrderBook('123', 3,
    async () => Response.json({ ...bookFixture, asks: [{ price: '0.44', size: '1' }] }), () => bookNow), { code: 'CLOB_BOOK_INVALID' })
  await assert.rejects(fetchClobOrderBook('123', 3,
    async () => new Response(null, { status: 404 })), { code: 'CLOB_BOOK_NOT_FOUND' })
})

test('authenticated HTTP MCP supports public depth and gates mutations, then preserves simulated order deduplication', async (t) => {
  const token = 'offline-test-token-not-a-live-credential'
  const environment = { ...enabledEnvironment(), HERMES_TRADING_ENABLED: 'false' }
  const execution = fakeExecution()
  let buyCount = 0
  let cancelCount = 0
  execution.placeFakBuy = async () => { buyCount++; return { orderId: 'simulated-1' } }
  execution.cancelOrder = async () => { cancelCount++; return {} }
  const backend = new TradingBackend(new MemoryAudit(), execution, environment, async () => [])
  const http = createMcpHttpServer(token, new Map([['/mcp', () => createTradingServer(backend, {
    requireLiveForCancellation: true,
    readBook: (asset, limit) => fetchClobOrderBook(asset, limit, async () => Response.json(bookFixture), () => bookNow),
  })]]))
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const address = http.address()
  assert(address && typeof address === 'object')
  const url = new URL(`http://127.0.0.1:${address.port}/mcp`)
  const headers = { Authorization: `Bearer ${token}` }
  const client = new Client({ name: 'offline-test', version: '1' })
  t.after(async () => {
    await client.close()
    await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()))
  })
  assert.equal((await fetch(url)).status, 401)
  assert.equal((await fetch(url, { headers: { ...headers, Origin: 'https://example.test' } })).status, 403)
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
  const { tools } = await client.listTools()
  assert.equal(tools.length, 11)
  assert.equal(tools.find(tool => tool.name === 'get_clob_order_book')?.annotations?.readOnlyHint, true)

  async function call(name: string, args?: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args })
    assert.ok(Array.isArray(result.content))
    const content = result.content[0]
    assert.equal(content.type, 'text')
    return JSON.parse(content.text)
  }
  assert.equal((await call('get_trading_capabilities')).mode, 'disabled')
  assert.deepEqual(await call('get_current_positions'), [])
  assert.equal((await call('get_clob_order_book', { tokenId: '123' })).bestBid.price, .45)
  const buy = { confirmation: 'PLACE_LIVE_ORDER', clientOrderId: 'offline-order-1',
    tokenId: '123', amountUsd: 1, maxSpendUsd: 1, maxPrice: .46 }
  assert.equal((await call('place_fak_buy', buy)).code, 'TRADING_DISABLED')
  assert.equal((await call('cancel_order', { orderId: 'dummy', confirmation: 'CANCEL_LIVE_ORDER' })).code, 'TRADING_DISABLED')
  assert.equal(buyCount, 0)
  assert.equal(cancelCount, 0)

  environment.HERMES_TRADING_ENABLED = 'true'
  assert.equal((await call('place_fak_buy', buy)).orderId, 'simulated-1')
  assert.equal((await call('place_fak_buy', buy)).replayed, true)
  assert.equal((await call('reconcile_order', { orderId: 'simulated-1', tokenId: '123' })).terminal, true)
  assert.equal(buyCount, 1)
})
