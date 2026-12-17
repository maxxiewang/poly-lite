import { ChainId, OrderBuilder, Side } from '@predictdotfun/sdk'
import { formatEther, parseEther, parseUnits } from 'ethers'
import { Blocked, requireCheck as check } from './execution'

// Offline SDK arithmetic only. Scanning never needs a wallet or RPC connection.
const calculator = OrderBuilder.make(ChainId.BnbMainnet)
type Level = [number, number]

export function marketSize(q: number, bps: number) {
  check(
    Number.isSafeInteger(q) && q > 0 && Number.isInteger(bps) && bps >= 0 && bps <= 1000,
    '份额或费率无效',
  )
  // Round gross UP at the SDK's five significant digits. Even if a better
  // fill increases the fee in shares, withholding cannot exceed rate * gross.
  const target = parseEther(String(q)) * BigInt(10000)
  const rate = BigInt(10000 - bps)
  const unit = BigInt('1' + '0'.repeat((target / rate).toString().length - 5))
  return ((target + rate * unit - BigInt(1)) / (rate * unit)) * unit
}
export function capPrice(asks: [number, number][], q: number) {
  let left = q
  for (const [price, n] of [...asks].sort((a, b) => a[0] - b[0])) {
    check(price > 0 && price < 1 && Number.isFinite(n) && n > 0, '盘口格式异常')
    left -= n
    if (left <= 0) return price
  }
  throw new Blocked('盘口深度不足')
}

export function orderCost(
  q: number,
  bps: number,
  rate: number,
  predictAsks: (readonly [number, number])[],
  polyAsks: Level[],
) {
  check(rate >= 0 && rate <= 1, '市场费率无效')
  const gross = marketSize(q, bps)
  const asks = predictAsks.map(([p, n]): Level => [Number(p.toFixed(10)), n]).sort((a, b) => a[0] - b[0])
  capPrice(asks, Number(formatEther(gross)))
  const amounts = calculator.getMarketOrderAmounts(
    { side: Side.BUY, quantityWei: gross, slippageBps: BigInt(0) },
    { asks, bids: [], updateTimestampMs: 0 },
  )
  const price = capPrice(polyAsks, q)
  const notional = parseUnits((price * q).toFixed(6), 6)
  check(notional % BigInt(10000) === BigInt(0), 'Poly 买入金额必须精确到美分')
  check(
    amounts.takerAmount === gross && amounts.makerAmount >= parseEther('1') && notional >= BigInt(1000000),
    '最小金额或份额不满足',
  )
  // A price improvement cannot increase total cost for 0 <= rate <= 1.
  const polyCap = notional + BigInt(Math.ceil(q * rate * price * (1 - price) * 100000)) * BigInt(10)
  const costCap = Number(formatEther(amounts.makerAmount)) + Number(polyCap) / 1e6
  return { gross, amounts, price, notional, polyCap, costCap }
}
