import assert from 'node:assert/strict'
import test from 'node:test'

import { CryptoFifteenMinuteReversalController } from '../services/crypto-15m/reversal-position-controller'

const market = {
  asset: 'BTC' as const,
  eventSlug: 'btc-example',
  conditionId: 'condition',
  windowStartMs: 0,
  windowEndMs: 900_000,
  upTokenId: 'up-token',
  downTokenId: 'down-token',
}

test('a reverse signal concurrently keeps the new BUY path independent and sells all confirmed old shares at bid minus 20c', async () => {
  const sells: Array<{ tokenId: string; shares: number; minPrice: number }> = []
  const subject = new CryptoFifteenMinuteReversalController({
    market,
    sellSlippage: .20,
    getBestBid: (outcome) => outcome === 'UP' ? .64 : .35,
    submitSell: async (input) => { sells.push(input); return { orderId: 'sell-up-1' } },
  })
  subject.registerBuyOrder('buy-up-1', 'up-token')
  subject.registerBuyOrder('buy-up-2', 'up-token')
  subject.ingestTrade({ tradeId: 'buy-fill-1', orderIds: ['buy-up-1'], tokenId: 'up-token', side: 'BUY', shares: 1.4, price: .65 })
  subject.ingestTrade({ tradeId: 'buy-fill-2', orderIds: ['buy-up-2'], tokenId: 'up-token', side: 'BUY', shares: .9, price: .64 })

  subject.reverseForEntry('DOWN')
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(sells, [{ conditionId: 'condition', tokenId: 'up-token', outcome: 'UP', shares: 2.3, minPrice: .44 }])
  assert.deepEqual(subject.snapshot().find((position) => position.tokenId === 'up-token'), {
    tokenId: 'up-token', outcome: 'UP', confirmedShares: 2.3, reservedSellShares: 2.3, reverseActive: true,
  })
})

test('a partial SELL fill releases only its filled shares and the terminal update immediately submits the residual', async () => {
  const sells: Array<{ tokenId: string; shares: number; minPrice: number }> = []
  const subject = new CryptoFifteenMinuteReversalController({
    market,
    sellSlippage: .20,
    getBestBid: () => .70,
    submitSell: async (input) => { sells.push(input); return { orderId: `sell-${sells.length}` } },
  })
  subject.registerBuyOrder('buy-up', 'up-token')
  subject.ingestTrade({ tradeId: 'buy-fill', orderIds: ['buy-up'], tokenId: 'up-token', side: 'BUY', shares: 3, price: .65 })
  subject.reverseForEntry('DOWN')
  await new Promise((resolve) => setImmediate(resolve))
  subject.ingestTrade({ tradeId: 'sell-fill', orderIds: ['sell-1'], tokenId: 'up-token', side: 'SELL', shares: 1.25, price: .70 })
  subject.ingestOrder({ orderId: 'sell-1', tokenId: 'up-token', status: 'MATCHED', sizeMatched: 1.25 })
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(sells, [
    { conditionId: 'condition', tokenId: 'up-token', outcome: 'UP', shares: 3, minPrice: .50 },
    { conditionId: 'condition', tokenId: 'up-token', outcome: 'UP', shares: 1.75, minPrice: .50 },
  ])
})

test('a late old-direction BUY fill after reversal is immediately swept, without selling it twice', async () => {
  const sells: Array<{ tokenId: string; shares: number; minPrice: number }> = []
  const subject = new CryptoFifteenMinuteReversalController({
    market,
    sellSlippage: .20,
    getBestBid: () => .60,
    submitSell: async (input) => { sells.push(input); return { orderId: `sell-${sells.length}` } },
  })
  subject.registerBuyOrder('buy-up-late', 'up-token')
  subject.reverseForEntry('DOWN')
  subject.ingestTrade({ tradeId: 'late-fill', orderIds: ['buy-up-late'], tokenId: 'up-token', side: 'BUY', shares: 1.1, price: .65 })
  subject.ingestTrade({ tradeId: 'late-fill', orderIds: ['buy-up-late'], tokenId: 'up-token', side: 'BUY', shares: 1.1, price: .65 })
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(sells, [{ conditionId: 'condition', tokenId: 'up-token', outcome: 'UP', shares: 1.1, minPrice: .40 }])
})

test('a new flip makes its own direction current, so late fills for it are retained rather than immediately resold', async () => {
  const sells: Array<{ tokenId: string; shares: number }> = []
  const subject = new CryptoFifteenMinuteReversalController({
    market,
    sellSlippage: .20,
    getBestBid: () => .60,
    submitSell: async (input) => { sells.push(input); return { orderId: `sell-${sells.length}` } },
  })
  subject.registerBuyOrder('buy-up', 'up-token')
  subject.reverseForEntry('DOWN')
  subject.reverseForEntry('UP')
  subject.ingestTrade({ tradeId: 'late-up-fill', orderIds: ['buy-up'], tokenId: 'up-token', side: 'BUY', shares: 1.1, price: .65 })
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(sells, [])
  assert.deepEqual(subject.snapshot().find((position) => position.tokenId === 'up-token'), {
    tokenId: 'up-token', outcome: 'UP', confirmedShares: 1.1, reservedSellShares: 0, reverseActive: false,
  })
})

test('repeated reversals keep one ledger per token: each old side is exited once and a late fill is judged against the latest direction', async () => {
  const sells: Array<{ tokenId: string; shares: number }> = []
  const subject = new CryptoFifteenMinuteReversalController({
    market,
    sellSlippage: .20,
    getBestBid: () => .70,
    submitSell: async (input) => { sells.push(input); return { orderId: `sell-${sells.length}` } },
  })
  subject.registerBuyOrder('buy-up-1', 'up-token')
  subject.registerBuyOrder('buy-down-1', 'down-token')
  subject.registerBuyOrder('buy-up-late', 'up-token')
  subject.registerBuyOrder('buy-down-late', 'down-token')
  subject.ingestTrade({ tradeId: 'up-1', orderIds: ['buy-up-1'], tokenId: 'up-token', side: 'BUY', shares: 1.4, price: .65 })

  subject.reverseForEntry('DOWN')
  await new Promise((resolve) => setImmediate(resolve))
  subject.ingestTrade({ tradeId: 'down-1', orderIds: ['buy-down-1'], tokenId: 'down-token', side: 'BUY', shares: 1.2, price: .65 })
  subject.reverseForEntry('UP')
  await new Promise((resolve) => setImmediate(resolve))
  subject.ingestTrade({ tradeId: 'up-late', orderIds: ['buy-up-late'], tokenId: 'up-token', side: 'BUY', shares: .5, price: .65 })
  subject.ingestTrade({ tradeId: 'down-late', orderIds: ['buy-down-late'], tokenId: 'down-token', side: 'BUY', shares: .3, price: .65 })
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(sells.map(({ tokenId, shares }) => ({ tokenId, shares: Number(shares.toFixed(6)) })), [
    { tokenId: 'up-token', shares: 1.4 },
    { tokenId: 'down-token', shares: 1.2 },
    { tokenId: 'down-token', shares: .3 },
  ])
  assert.deepEqual(subject.snapshot().find((position) => position.tokenId === 'up-token'), {
    tokenId: 'up-token', outcome: 'UP', confirmedShares: 1.9, reservedSellShares: 1.4, reverseActive: false,
  })
})
