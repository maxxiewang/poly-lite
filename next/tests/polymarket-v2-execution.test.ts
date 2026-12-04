import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createPriceCappedV2Execution,
  deriveOrCreateV2Credentials,
  normalizeV2OrderResponse,
  resolveV2UserWsCredentials,
  signatureTypeFromEnv,
  submitWeatherEntryPair,
} from '../scripts/polymarket-v2-execution.mjs'

test('v2 credential provisioning derives an existing L2 key before attempting creation', async () => {
  let createCalls = 0
  const creds = await deriveOrCreateV2Credentials({
    deriveApiKey: async () => ({ key: 'existing-key', secret: 'secret', passphrase: 'passphrase' }),
    createApiKey: async () => { createCalls += 1; return { key: 'new-key' } },
  })
  assert.equal(creds.key, 'existing-key')
  assert.equal(createCalls, 0)
})

test('v2 credential provisioning creates only after derivation reports no key', async () => {
  let createCalls = 0
  const creds = await deriveOrCreateV2Credentials({
    deriveApiKey: async () => { throw new Error('no existing key') },
    createApiKey: async () => { createCalls += 1; return { key: 'new-key', secret: 'secret', passphrase: 'passphrase' } },
  })
  assert.equal(creds.key, 'new-key')
  assert.equal(createCalls, 1)
})

test('User WS credentials prefer complete explicit configuration', async () => {
  let factoryCalls = 0
  const credentials = await resolveV2UserWsCredentials({
    environment: { NODE_ENV: 'test', POLYMARKET_API_KEY: ' configured-key ', POLYMARKET_API_SECRET: ' configured-secret ', POLYMARKET_API_PASSPHRASE: ' configured-passphrase ' },
    createUnauthenticatedClient: async () => { factoryCalls += 1; throw new Error('must not derive configured credentials') },
  })
  assert.deepEqual(credentials, { apiKey: 'configured-key', secret: 'configured-secret', passphrase: 'configured-passphrase' })
  assert.equal(factoryCalls, 0)
})

test('User WS credentials derive an existing wallet L2 key when configuration is absent', async () => {
  const credentials = await resolveV2UserWsCredentials({
    environment: { NODE_ENV: 'test' },
    createUnauthenticatedClient: async () => ({
      deriveApiKey: async () => ({ key: 'derived-key', secret: 'derived-secret', passphrase: 'derived-passphrase' }),
      createApiKey: async () => { throw new Error('must not create when derivation works') },
    }),
  })
  assert.deepEqual(credentials, { apiKey: 'derived-key', secret: 'derived-secret', passphrase: 'derived-passphrase' })
})

test('v2 execution warms market metadata before a threshold entry', async () => {
  const warmed: string[] = []
  let versionCalls = 0
  const execution = createPriceCappedV2Execution({
    createClient: async () => ({
      getClobMarketInfo: async (conditionId: string) => { warmed.push(conditionId) },
      getVersion: async () => { versionCalls += 1; return 2 },
      createAndPostMarketOrder: async () => { throw new Error('placeBuy was not expected during warm-up') },
    }),
  })

  await execution.warm({ conditionId: 'condition-15m' })
  assert.deepEqual(warmed, ['condition-15m'])
  assert.equal(versionCalls, 1)
})

test('v2 credential preflight does not read market data or place an order', async () => {
  let clientCalls = 0
  const execution = createPriceCappedV2Execution({
    createClient: async () => {
      clientCalls += 1
      return {
        getClobMarketInfo: async () => { throw new Error('not expected') },
        getVersion: async () => { throw new Error('not expected') },
        createAndPostMarketOrder: async () => { throw new Error('not expected') },
      }
    },
  })
  assert.deepEqual(await execution.ensureCredentials(), { executionAdapter: 'clob-client-v2', credentialsReady: true })
  assert.equal(clientCalls, 1)
})

test('v2 open orders sends both the asset and its condition, and propagates authenticated errors', async (context) => {
  const market = '0x' + 'ab'.repeat(32)
  const openOrder = { id: 'order', asset_id: '123', market }
  let reject = false
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'https://clob.polymarket.com/markets-by-token/123')
    return Response.json({ condition_id: market, primary_token_id: '456', secondary_token_id: '123' })
  })
  const execution = createPriceCappedV2Execution({
    createClient: async () => ({
      getClobMarketInfo: async () => { throw new Error('unexpected warm-up') },
      getVersion: async () => { throw new Error('unexpected version lookup') },
      createAndPostMarketOrder: async () => { throw new Error('unexpected submission') },
      getOpenOrders: async (params: unknown) => {
        assert.deepEqual(params, { market, asset_id: '123' })
        if (reject) throw new Error('upstream rejected')
        return [openOrder]
      },
    }),
  })
  assert.deepEqual(await execution.getOpenOrders('123'), [openOrder])
  reject = true
  await assert.rejects(execution.getOpenOrders('123'), /upstream rejected/)
})

test('v2 open orders rejects invalid or mismatched market lookup results before asking for orders', async (context) => {
  const market = '0x' + 'ab'.repeat(32)
  const fetchMock = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ condition_id: market, primary_token_id: '456', secondary_token_id: '789' }))
  const execution = createPriceCappedV2Execution({
    createClient: async () => { throw new Error('unexpected authenticated request') },
  })
  await assert.rejects(execution.getOpenOrders('not-a-token'), /invalid_open_orders_token/)
  assert.equal(fetchMock.mock.callCount(), 0)
  await assert.rejects(execution.getOpenOrders('123'), /invalid_open_orders_market/)
  fetchMock.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }))
  await assert.rejects(execution.getOpenOrders('123'), { message: 'open_orders_market_http_error', status: 503 })
})

test('v2 BUY FAK signs the strategy cap and keeps the all-in budget', async () => {
  const posted: unknown[] = []
  const execution = createPriceCappedV2Execution({
    createClient: async () => ({
      getClobMarketInfo: async () => { throw new Error('market was expected to be prewarmed') },
      getVersion: async () => { throw new Error('version was expected to be prewarmed') },
      createAndPostMarketOrder: async (...args: any[]) => {
        posted.push(args)
        return { success: true, orderID: 'v2-order-id', status: 'matched', takingAmount: '1.466', makingAmount: '1.1' }
      },
    }),
  })

  const response = await execution.placeBuy({ tokenId: 'up-token', amount: 1.10, maxSpend: 1.10, maxPrice: .75 })
  assert.deepEqual(response, {
    orderId: 'v2-order-id',
    status: 'matched',
    executionAdapter: 'clob-client-v2',
    requestedAmountUsd: 1.10,
    maxSpendUsd: 1.10,
    signedPrice: .75,
    raw: { success: true, orderID: 'v2-order-id', status: 'matched', takingAmount: '1.466', makingAmount: '1.1' },
  })
  assert.deepEqual(posted, [[{
    tokenID: 'up-token', side: 'BUY', price: .75, amount: 1.10,
    userUSDCBalance: 1.10, orderType: 'FAK',
  }, undefined, 'FAK']])
})

test('v2 SELL FAK signs its price floor and submits a share amount without a book read', async () => {
  const posted: unknown[] = []
  const execution = createPriceCappedV2Execution({
    createClient: async () => ({
      getClobMarketInfo: async () => { throw new Error('a reverse sell must not fetch market metadata') },
      getVersion: async () => { throw new Error('not expected') },
      createAndPostMarketOrder: async (...args: any[]) => {
        posted.push(args)
        return { success: true, orderID: 'v2-sell-id', status: 'matched' }
      },
    }),
  })

  const response = await execution.placeSell({ tokenId: 'old-up-token', shares: 1.466, minPrice: .44 })
  assert.deepEqual(response, {
    orderId: 'v2-sell-id', status: 'matched', executionAdapter: 'clob-client-v2',
    requestedShares: 1.466, minPrice: .44,
    raw: { success: true, orderID: 'v2-sell-id', status: 'matched' },
  })
  assert.deepEqual(posted, [[{
    tokenID: 'old-up-token', side: 'SELL', price: .44, amount: 1.466, orderType: 'FAK',
  }, undefined, 'FAK']])
})

test('v2 false responses fail closed instead of becoming accepted audit records', () => {
  assert.throws(
    () => normalizeV2OrderResponse({ success: false, errorMsg: 'no orders found to match with FAK order.', status: 400 }, { amount: 1.10, maxSpend: 1.10, maxPrice: .75 }),
    (error: unknown) => error instanceof Error && error.name === 'RequestRejectedError' && error.message.includes('no orders found'),
  )
})

test('signature type parser preserves proxy wallets and rejects unknown values', () => {
  assert.equal(signatureTypeFromEnv('POLY_PROXY'), 1)
  assert.equal(signatureTypeFromEnv('EOA'), 0)
  assert.throws(() => signatureTypeFromEnv('not-a-wallet'))
})

test('guarded hold BUY requires warm metadata, rechecks deadline after signing, and performs one POST', async t => {
  for (const scenario of ['cold', 'expired', 'signing-expired', 'success', 'post-error']) {
    await t.test(scenario, async t => {
      let now = 1000
      let posts = 0
      let signs = 0
      t.mock.method(Date, 'now', () => now)
      const execution = createPriceCappedV2Execution({ createClient: async () => ({
        getClobMarketInfo: async () => ({}), getVersion: async () => 2,
        createAndPostMarketOrder: async () => assert.fail('hold must not use implicit SDK retry'),
        createMarketOrder: async (request: any) => {
          signs++
          assert.equal(request.price, .72)
          assert.equal(request.userUSDCBalance, 1.1)
          if (scenario === 'signing-expired') now = 2000
          return { signed: true }
        },
        postOrder: async (...args: any[]) => {
          posts++
          assert.deepEqual(args, [{ signed: true }, 'FAK', false, false])
          if (scenario === 'post-error') throw new Error('synthetic timeout')
          return { success: true, orderID: 'accepted', status: 'matched' }
        },
      }) })
      if (scenario !== 'cold') await execution.warm({ conditionId: 'market' })
      if (scenario === 'expired') now = 2000
      const attempt = execution.placeBuy({ tokenId: 'up', amount: 1.1, maxSpend: 1.1, maxPrice: .72, deadlineMs: 2000, conditionId: 'market' })
      if (scenario === 'success') assert.equal((await attempt).orderId, 'accepted')
      else await assert.rejects(attempt)
      assert.equal(posts, scenario === 'success' || scenario === 'post-error' ? 1 : 0)
      assert.equal(signs, scenario === 'cold' || scenario === 'expired' ? 0 : 1)
    })
  }
})

test('paired entry sends FAK and passive GTD independently with one POST each', async t => {
  const now = 10_000_000
  t.mock.method(Date, 'now', () => now)
  const posted: string[] = []
  let releaseFak!: () => void
  const fakWaiting = new Promise<void>(resolve => { releaseFak = resolve })
  const expiresAt = now / 1000 + 1800
  const execution = createPriceCappedV2Execution({ createClient: async () => ({
    getClobMarketInfo: async () => ({}), getVersion: async () => 2,
    createAndPostMarketOrder: async () => assert.fail('implicit FAK retry'),
    createAndPostOrder: async () => assert.fail('implicit GTD retry'),
    createMarketOrder: async (input: any, options: { version: number }) => {
      assert.equal(options.version, 3)
      assert.equal(input.userUSDCBalance, 5)
      return input
    },
    createOrder: async (input: any, options: { version: number }) => {
      assert.equal(options.version, 3)
      assert.deepEqual(input, { tokenID: '1', side: 'BUY', price: .89, size: 5, expiration: expiresAt + 60 })
      return input
    },
    postOrder: async (_signed: unknown, type: string, postOnly: boolean) => {
      posted.push(type)
      if (type === 'FAK') {
        assert.equal(postOnly, false)
        await fakWaiting
        return { success: true, orderID: 'fak-id', status: 'matched' }
      }
      try {
        assert.equal(type, 'GTD')
        assert.equal(postOnly, true)
        return { success: false, status: 400, errorMsg: 'post only would match' }
      } finally { releaseFak() }
    },
  }) })
  await execution.warm({ conditionId: 'market' })
  const result = await submitWeatherEntryPair(execution, { signingVersion: 3, tokenId: '1', conditionId: 'market', deadlineMs: now + 5000,
    amount: 5, maxSpend: 5, maxPrice: .979, gtd: { price: .89, shares: 5, expiresAt } })
  assert.deepEqual(posted.sort(), ['FAK', 'GTD'])
  assert.deepEqual(result, { fak: { orderId: 'fak-id', status: 'matched' }, gtd: { error: 'rejected', signingVersion: 3, stage: 'response', httpStatus: 400, errorCode: undefined } })
})

test('durable stop SELL signs once and posts once, with no convenience retry', async () => {
  let signed=0,posted=0
  const execution=createPriceCappedV2Execution({ createClient:async () => ({
    getClobMarketInfo:async () => ({}),getVersion:async () => 2,
    createAndPostMarketOrder:async () => { throw new Error('implicit retry path forbidden') },
    createMarketOrder:async (request: unknown) => { signed++;return request },
    postOrder:async (...args: unknown[]) => { posted++;assert.equal(args[3],false);return { success:true,orderID:'stop-id' } },
  }) })
  const response=await execution.placeSell({ tokenId:'t',shares:5,minPrice:.001,singlePost:true })
  assert.equal(response.orderId,'stop-id');assert.equal(signed,1);assert.equal(posted,1)
})
test('malformed SELL acceptance is unknown, not an explicit rejection eligible for retry', async () => {
  const execution=createPriceCappedV2Execution({ createClient:async () => ({
    getClobMarketInfo:async () => ({}),getVersion:async () => 2,
    createAndPostMarketOrder:async () => ({ success:true }),
  }) })
  await assert.rejects(execution.placeSell({ tokenId:'t',shares:5,minPrice:.001 }), e => e instanceof Error && e.name !== 'RequestRejectedError')
})

test('stop signing failure is not sent; explicit HTTP rejection is retryable; server failure stays unknown',async () => {
  for (const scenario of ['sign','reject','server']) {
    let posts=0
    const execution=createPriceCappedV2Execution({ createClient:async () => ({
      getClobMarketInfo:async () => ({}),getVersion:async () => 2,createAndPostMarketOrder:async () => ({}),
      createMarketOrder:async () => { if(scenario==='sign') throw new Error('metadata timeout');return {} },
      postOrder:async () => { posts++;throw Object.assign(new Error('response'),{ name:'ApiError',status:scenario==='reject'?400:500 }) },
    }) })
    await assert.rejects(execution.placeSell({ tokenId:'t',shares:5,minPrice:.001,singlePost:true }),e => e instanceof Error && e.name===(scenario==='sign'?'OrderNotSentError':scenario==='reject'?'RequestRejectedError':'ApiError'))
    assert.equal(posts,scenario==='sign'?0:1)
  }
})

test('market protocol selects balances, manual orders and a single stop SELL for each asset', async () => {
  const { createSigningVersionLookup } = await import('../scripts/polymarket-market-protocol.mjs')
  for (const version of ['v1', 'v2']) {
    const expected = version === 'v2' ? 3 : 2
    const conditionId = '0x' + 'a'.repeat(64)
    let reads = 0
    const lookup = createSigningVersionLookup(async url => {
      reads++
      if (String(url).includes('/markets-by-token/')) return Response.json({ condition_id: conditionId })
      return Response.json([{ version, conditionId, positionIds: ['15', '16'], clobTokenIds: '["12","13"]' }])
    })
    const tokenId = version === 'v2' ? '15' : '12'
    const signingVersion = await lookup(tokenId, undefined)
    assert.equal(signingVersion, expected)
    assert.equal(await lookup(tokenId, conditionId), expected)
    assert.equal(reads, 2)
    await assert.rejects(lookup('99', conditionId), /market_asset_mismatch/)
    let posts = 0
    const accepted = { success: true, orderID: 'receipt' }
    const sign = (_request: unknown, options: { version: number }) => {
      assert.equal(options.version, expected)
      return accepted
    }
    const client = {
      getVersion: async () => 2, getClobMarketInfo: async () => ({}),
      getBalanceAllowance: async (params: unknown) => {
        assert.deepEqual(params, { asset_type: expected === 3 ? 'CONDITIONAL-V2' : 'CONDITIONAL', token_id: tokenId })
        return { balance: '5000000' }
      },
      createMarketOrder: async (...args: Parameters<typeof sign>) => sign(...args),
      createAndPostMarketOrder: async (...args: Parameters<typeof sign>) => sign(...args),
      createAndPostOrder: async (...args: Parameters<typeof sign>) => sign(...args),
      postOrder: async () => { posts++; return accepted },
    }
    const execution = createPriceCappedV2Execution({ createClient: async () => client })
    assert.deepEqual(await execution.getTokenBalance(tokenId, signingVersion), { shares: 5 })
    await execution.placeSell({ tokenId, signingVersion, singlePost: true, shares: 5, minPrice: .3 })
    assert.equal(posts, 1)
    await execution.placeBuy({ tokenId, signingVersion, amount: 5, maxSpend: 5, maxPrice: .9 })
    await execution.placeSell({ tokenId, signingVersion, shares: 5, minPrice: .3 })
    await execution.placeLimit({ tokenId, signingVersion, side: 'BUY', size: 5, price: .3, expiration: Math.floor(Date.now()/1000)+3600 })
  }
})
