import { tradingConfig } from './worker-status'
import { AddressesByChainId, ChainId, OrderBuilder, Side as PredictSide } from '@predictdotfun/sdk'
import {
  AssetType,
  Chain,
  ClobClient,
  getContractConfig,
  OrderType,
  Side,
  SignatureTypeV2,
} from '@polymarket/clob-client-v2'
import { Contract, JsonRpcProvider, Wallet, formatEther, getAddress, parseEther, parseUnits } from 'ethers'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { polygon } from 'viem/chains'
import { setTimeout as sleep } from 'node:timers/promises'
import { Blocked, requireCheck as check, type Prepare } from './execution'
import { matchMarket, type Market, type Gamma, type Book } from './scan'
import { validPredict } from './books'
import { predictNoAsks } from './quote'

type Env = Record<string, string | undefined>
const need = (env: Env, name: string) => {
  const value = env[name]?.trim()
  check(value, '缺少配置 ' + name)
  return value
}
function privateKey(env: Env, name: string): `0x${string}` {
  const key = need(env, name).replace(/^0x/i, '')
  check(/^[a-f0-9]{64}$/i.test(key), '体育钱包配置格式错误')
  return `0x${key}`
}
async function poll(checkFill: () => Promise<boolean>) {
  for (let i = 0; i < 12; i++) {
    if (i) await sleep(1500)
    try {
      if (await checkFill()) return true
    } catch {
      /* Only reads may retry. */
    }
  }
  return false
}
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

export async function createBroker(source: Env): Promise<Prepare> {
  const { missing, values: env, creds } = tradingConfig(source)
  check(!missing.length, '缺少 ' + missing.join('、'))
  const key = need(env, 'PREDICT_API_KEY')
  const account = getAddress(need(env, 'PREDICT_ACCOUNT'))
  const predictKey = privateKey(env, 'PREDICT_PRIVATE_KEY')
  const polyKey = privateKey(env, 'POLY_PRIVATE_KEY')
  const funder = getAddress(need(env, 'POLY_FUNDER'))
  const signatureType =
    SignatureTypeV2[need(env, 'POLY_SIGNATURE_TYPE').toUpperCase() as keyof typeof SignatureTypeV2]
  check(typeof signatureType === 'number', 'Poly 签名类型无效')
  const signer = createWalletClient({
    account: privateKeyToAccount(polyKey),
    chain: polygon,
    transport: http(),
  })
  check(
    signatureType !== SignatureTypeV2.EOA || signer.account.address.toLowerCase() === funder.toLowerCase(),
    'Poly EOA 与资金地址不匹配',
  )
  const options = {
    host: 'https://clob.polymarket.com',
    chain: Chain.POLYGON,
    signer,
    signatureType,
    funderAddress: funder,
    throwOnError: true,
    retryOnError: false,
  }
  // Only derive an existing credential. Never create or rotate keys on a shared wallet.
  async function derive() {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        new ClobClient(options).deriveApiKey(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error()), 8000)
        }),
      ])
      if (result?.key && result.secret && result.passphrase) return result
    } catch {
      // SDK errors may contain request headers.
    } finally {
      clearTimeout(timer)
    }
    throw new Blocked('Poly 现有 API 凭据派生失败，请检查网络和签名账户，或配置完整 API 凭据')
  }
  const poly = new ClobClient({ ...options, creds: creds ?? (await derive()) })
  const provider = new JsonRpcProvider('https://bsc-dataseed.bnbchain.org/', 56)
  const wallet = new Wallet(predictKey, provider)
  async function predict<T>(path: string, jwt?: string, body?: unknown): Promise<T> {
    const r = await fetch('https://api.predict.fun/v1/' + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'x-api-key': key,
        'Content-Type': 'application/json',
        ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}),
      },
      ...(body
        ? { method: 'POST', body: JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? String(v) : v)) }
        : {}),
    })
    check(r.ok, 'Predict 请求失败 ' + r.status)
    const json = await r.json()
    check(json.success && json.data, 'Predict 返回异常')
    return json.data
  }
  return async (pair, row) => {
    const {
      condition,
      market,
      quote: { q, i },
      game,
    } = pair.confirmed
    const { maxBookAgeMs, maxSkewMs } = pair.config
    const token = row.tokens?.[1 - i]
    check(
      /^0x[0-9a-f]{64}$/i.test(condition) &&
        row.conditionId === condition &&
        game === row.slug &&
        market === row.id &&
        token &&
        /^\d+$/.test(token) &&
        row.matched &&
        row.auditReady &&
        !row.blocked,
      '关联市场未核验',
    )
    const [builder, challenge, m, info, collateral, gamma] = await Promise.all([
      OrderBuilder.make(ChainId.BnbMainnet, wallet, { predictAccount: account as `0x${string}` }),
      predict<{ message: string }>('auth/message'),
      predict<Market>('markets/' + market),
      poly.getClobMarketInfo(condition),
      poly.getBalanceAllowance({ asset_type: AssetType.COLLATERAL }),
      fetch('https://gamma-api.polymarket.com/markets?condition_ids=' + condition, {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }).then(async (r) => {
        check(r.ok, 'Gamma 复核失败')
        return (await r.json()) as Gamma[]
      }),
    ])
    const g = gamma[0]
    const outcome = m.outcomes.find((o) => o.indexSet === i + 1)
    const pid = outcome?.onChainId
    const { isNegRisk, isYieldBearing } = m
    check(
      gamma.length === 1 &&
        g.version === row.protocol &&
        ['v1', 'v2'].includes(g.version ?? '') &&
        m.id === market &&
        m.categorySlug === game &&
        m.question === row.question &&
        m.tradingStatus === 'OPEN' &&
        typeof isNegRisk === 'boolean' &&
        typeof isYieldBearing === 'boolean' &&
        pid &&
        /^\d+$/.test(pid) &&
        row.predictTokens?.[i] === pid &&
        outcome?.name === pair.confirmed.predict &&
        JSON.stringify(matchMarket(m, g)) === JSON.stringify(row.tokens) &&
        info.c.toLowerCase() === condition &&
        info.t.some((t) => t?.t === token) &&
        info.ao !== false,
      '盘口规则、方向或交易状态已变化',
    )
    const rate = g.feesEnabled === false ? 0 : g.feeSchedule?.rate
    check(
      m.feeExponent === 1 &&
        m.feeRateBps === row.bps &&
        rate !== undefined &&
        rate >= 0 &&
        rate <= 1 &&
        rate === (info.fd?.r ?? 0) &&
        rate === row.polyFees?.rate &&
        (!rate || (info.fd?.e === 1 && g.feeSchedule?.exponent === 1)),
      '市场费率不匹配',
    )
    const flags = { isNegRisk, isYieldBearing }
    const addresses = AddressesByChainId[56]
    const ctf = isYieldBearing
      ? isNegRisk
        ? addresses.YIELD_BEARING_NEG_RISK_CONDITIONAL_TOKENS
        : addresses.YIELD_BEARING_CONDITIONAL_TOKENS
      : isNegRisk
        ? addresses.NEG_RISK_CONDITIONAL_TOKENS
        : addresses.CONDITIONAL_TOKENS
    const shares = new Contract(ctf, ['function balanceOf(address,uint256) view returns(uint256)'], provider)
    const holding = async () => BigInt(await shares.balanceOf(account, pid))
    check(typeof challenge.message === 'string' && challenge.message.length > 0, 'Predict 登录消息缺失')
    const signature = await builder.signPredictAccountMessage(challenge.message)
    const [auth, approvals, balance, prior] = await Promise.all([
      predict<{ token: string }>('auth', undefined, {
        message: challenge.message,
        signature,
        signer: account,
      }),
      builder.checkApprovals(
        builder.getApprovalSteps({ ...flags, operation: 'TRADE', side: PredictSide.BUY }),
      ),
      builder.balanceOf('USDT', account),
      holding(),
    ])
    check(
      auth.token && approvals.length && approvals.every((a) => a.satisfied),
      'Predict 登录或买入授权未通过',
    )
    const [book, depth] = await Promise.all([
      predict<Book>('markets/' + market + '/orderbook'),
      poly.getOrderBook(token),
    ])
    const now = Date.now(),
      pAt = Number(book.updateTimestampMs),
      cAt = Number(depth.timestamp)
    const expires = Math.min(pAt, cAt) + maxBookAgeMs
    check(
      book.marketId === market &&
        validPredict(book) &&
        depth.asset_id === token &&
        depth.market.toLowerCase() === condition &&
        Number(depth.min_order_size) > 0 &&
        q >= Number(depth.min_order_size) &&
        Number(depth.tick_size) === info.mts &&
        depth.neg_risk === (info.nr ?? false),
      '盘口标识或最小订单异常',
    )
    check(
      Math.abs(pAt - cAt) <= maxSkewMs && Math.max(pAt, cAt) <= now + 250 && expires > now,
      '盘口过期或不同步',
    )
    const gross = marketSize(q, m.feeRateBps)
    const asks: [number, number][] = (
      i === 0
        ? book.asks
        : predictNoAsks(book.bids).map(([p, n]): [number, number] => [Number(p.toFixed(10)), n])
    )
      .slice()
      .sort((a, b) => a[0] - b[0])
    capPrice(asks, Number(formatEther(gross)))
    const amounts = builder.getMarketOrderAmounts(
      { side: PredictSide.BUY, quantityWei: gross, slippageBps: BigInt(0) },
      { asks, bids: [], marketId: market, updateTimestampMs: pAt },
    )
    const price = capPrice(
      depth.asks.map((l) => [Number(l.price), Number(l.size)]),
      q,
    )
    const notional = parseUnits((price * q).toFixed(6), 6)
    check(notional % BigInt(10000) === BigInt(0), 'Poly 买入金额必须精确到美分')
    const exchange = getContractConfig(137)
    const spender =
      g.version === 'v2'
        ? exchange.exchangeV3
        : depth.neg_risk
          ? exchange.negRiskExchangeV2
          : exchange.exchangeV2
    const allowance = Object.entries(collateral.allowances).find(
      ([a]) => a.toLowerCase() === spender.toLowerCase(),
    )?.[1]
    // A price improvement cannot increase total cost for 0 <= rate <= 1.
    const polyCap = notional + BigInt(Math.ceil(q * rate * price * (1 - price) * 100000)) * BigInt(10)
    check(
      allowance &&
        BigInt(allowance) >= polyCap &&
        BigInt(collateral.balance) >= polyCap &&
        balance >= amounts.makerAmount,
      '可用余额或交易授权不足',
    )
    check(
      amounts.takerAmount === gross && amounts.makerAmount >= parseEther('1') && notional >= BigInt(1000000),
      '最小金额或份额不满足',
    )
    const costCap = Number(formatEther(amounts.makerAmount)) + Number(polyCap) / 1e6
    check(
      costCap <= pair.config.maxTotalUsd && q >= costCap * (1 + pair.config.minRoiPercent / 100),
      '最差成交价格不达标',
    )
    const order = builder.buildOrder('MARKET', {
      side: PredictSide.BUY,
      tokenId: pid,
      makerAmount: amounts.makerAmount,
      takerAmount: gross,
      feeRateBps: m.feeRateBps,
    })
    const typed = builder.buildTypedData(order, flags)
    const hash = builder.buildTypedDataHash(typed)
    const [signed, polyOrder] = await Promise.all([
      builder.signTypedDataOrder(typed),
      poly.createOrder(
        { side: Side.BUY, tokenID: token, price, size: q },
        { version: g.version === 'v2' ? 3 : 2, negRisk: depth.neg_risk },
      ),
    ])
    check(
      polyOrder.tokenId === token &&
        BigInt(polyOrder.takerAmount) === parseUnits(String(q), 6) &&
        BigInt(polyOrder.makerAmount) === notional &&
        polyOrder.maker.toLowerCase() === funder.toLowerCase(),
      'Poly 签名金额或账户不匹配',
    )
    return {
      expires,
      costCap,
      predictHash: hash,
      predict: {
        send: async () => {
          const data = await predict<{ orderId: string; orderHash: string }>('orders', auth.token, {
            data: {
              order: { ...signed, hash },
              pricePerShare: String(amounts.pricePerShare),
              strategy: 'MARKET',
              slippageBps: '0',
              isMinAmountOut: false,
              isFillOrKill: true,
            },
          })
          check(data.orderHash === hash, 'Predict 回执不匹配')
          return data.orderId
        },
        verify: (id) =>
          poll(async () => {
            const r = await predict<{
              id: string
              marketId: number
              order: { tokenId: string; hash: string }
              status: string
              amountFilled: string
            }>('orders/' + hash, auth.token)
            return (
              r.id === id &&
              r.marketId === market &&
              r.order.tokenId === pid &&
              r.order.hash === hash &&
              r.status === 'FILLED' &&
              BigInt(r.amountFilled) === gross &&
              (await holding()) - prior >= parseEther(String(q))
            )
          }),
      },
      poly: {
        send: async () => {
          const r = await poly.postOrder(polyOrder, OrderType.FOK, false, false)
          check(r.success && r.orderID, 'Poly 未返回成功回执')
          return r.orderID
        },
        verify: (id) =>
          poll(async () => {
            const r = await poly.getOrder(id)
            if (
              r.id !== id ||
              r.asset_id !== token ||
              r.market.toLowerCase() !== condition ||
              r.side !== 'BUY' ||
              Number(r.size_matched) !== q ||
              !r.associate_trades?.length
            )
              return false
            const trades = await Promise.all(
              Array.from(new Set(r.associate_trades)).map(async (tradeId) =>
                (await poly.getTrades({ id: tradeId }, true)).find(
                  (t) =>
                    t.id === tradeId &&
                    t.taker_order_id === id &&
                    t.asset_id === token &&
                    t.side === 'BUY' &&
                    t.status === 'CONFIRMED',
                ),
              ),
            )
            return (
              trades.every(Boolean) && Math.abs(trades.reduce((s, t) => s + Number(t?.size), 0) - q) < 1e-8
            )
          }),
      },
    }
  }
}
