import type { LiveMarkets } from './live'
import { ExecutionTiming, depthTrace } from './timing'
import { tradingConfig } from './worker-status'
import { AddressesByChainId, ChainId, OrderBuilder, Side as PredictSide } from '@predictdotfun/sdk'
import {
  AssetType,
  Chain,
  ClobClient,
  getContractConfig,
  createL2Headers,
  orderToJsonV2,
  isV2Order,
  type OrderResponse,
  OrderType,
  Side,
  SignatureTypeV2,
} from '@polymarket/clob-client-v2'
import { Contract, JsonRpcProvider, Wallet, getAddress, parseEther, parseUnits, formatEther } from 'ethers'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { polygon } from 'viem/chains'
import { setTimeout as sleep } from 'node:timers/promises'
import { Blocked, requireCheck as check, type Prepare, type ReceiptContext, type Verdict } from './execution'
import { matchMarket, type Market, type Gamma, type Book } from './scan'
import { synchronized, validPredict } from './books'
import { marketSize, orderCost } from './order-cost'
import { withinLimits, capRoi } from './filters'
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
export async function createBroker(
  source: Env,
  live?: Pick<LiveMarkets, 'predict' | 'poly' | 'invalidatePoly'>,
): Promise<Prepare> {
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
  const polyCreds = creds ?? (await derive())
  const poly = new ClobClient({ ...options, creds: polyCreds })
  const provider = new JsonRpcProvider('https://bsc-dataseed.bnbchain.org/', 56)
  const wallet = new Wallet(predictKey, provider)
  let session: { token: string; refreshAt: number } | undefined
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
    if (r.status === 401 && jwt && jwt === session?.token) session = undefined
    check(r.ok, 'Predict 请求失败 ' + r.status)
    const json = await r.json()
    check(json.success && json.data, 'Predict 返回异常')
    return json.data
  }
  // Lazily reuse initialization. A failed login is never cached or retried inside an order POST.
  let builderPromise: Promise<OrderBuilder> | undefined
  function getBuilder() {
    return (builderPromise ??= OrderBuilder.make(ChainId.BnbMainnet, wallet, {
      predictAccount: account as `0x${string}`,
    }).catch((error) => {
      builderPromise = undefined
      throw error
    }))
  }
  let loginPromise: Promise<string> | undefined
  function authToken() {
    if (session && Date.now() < session.refreshAt) return Promise.resolve(session.token)
    return (loginPromise ??= login().finally(() => {
      loginPromise = undefined
    }))
  }
  async function login() {
    const [builder, challenge] = await Promise.all([
      getBuilder(),
      predict<{ message: string }>('auth/message'),
    ])
    check(typeof challenge.message === 'string' && challenge.message.length > 0, 'Predict 登录消息缺失')
    const signature = await builder.signPredictAccountMessage(challenge.message)
    const { token } = await predict<{ token: string }>('auth', undefined, {
      message: challenge.message,
      signature,
      signer: account,
    })
    check(typeof token === 'string' && token.length > 0, 'Predict 登录未通过')
    session = { token, refreshAt: Date.now() + 23 * 3600000 }
    return token
  }
  function holding(ctf: string, pid: string) {
    const shares = new Contract(ctf, ['function balanceOf(address,uint256) view returns(uint256)'], provider)
    return shares.balanceOf(account, pid).then((value: bigint) => BigInt(value))
  }

  // This is the only recovery path. No signed payloads or credentials are stored.
  const reconcile: NonNullable<Prepare['reconcile']> = async (ctx, side, id): Promise<Verdict> => {
    if (ctx.account !== account || ctx.funder !== funder) return false
    const { hash, market, pid, ctf, q, token, condition } = ctx
    if (side === 'predict') {
      const r = await predict<{
        id: string
        marketId: number
        order: { tokenId: string; hash: string }
        status: string
        amountFilled: string
      }>('orders/' + hash, await authToken())
      if (
        !r.id ||
        (id && r.id !== id) ||
        r.marketId !== market ||
        r.order.tokenId !== pid ||
        r.order.hash !== hash
      )
        return false
      if (
        r.status === 'CANCELLED' &&
        /^0+$/.test(r.amountFilled) &&
        (await holding(ctf, pid)) === BigInt(ctx.prior)
      )
        return 'empty'
      return (
        r.status === 'FILLED' &&
        BigInt(r.amountFilled) === BigInt(ctx.gross) &&
        (await holding(ctf, pid)) - BigInt(ctx.prior) >= parseEther(String(q))
      )
    }
    if (!id) return false
    const r = await poly.getOrder(id)
    if (r.id !== id || r.asset_id !== token || r.market.toLowerCase() !== condition || r.side !== 'BUY')
      return false
    if (
      r.status === 'CANCELED' &&
      /^0(\.0+)?$/.test(r.size_matched) &&
      Array.isArray(r.associate_trades) &&
      r.associate_trades.length === 0
    )
      return 'empty'
    if (Number(r.size_matched) !== q || !r.associate_trades?.length) return false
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
    return trades.every(Boolean) && Math.abs(trades.reduce((s, t) => s + Number(t?.size), 0) - q) < 1e-8
  }

  async function verify(ctx: ReceiptContext, side: 'predict' | 'poly', id: string) {
    for (let attempt = 0; attempt < 12; attempt++) {
      if (attempt) await sleep(1500)
      try {
        const verdict = await reconcile(ctx, side, id)
        if (verdict) return verdict
      } catch {
        /* Transient read failures stay unconfirmed. Never repeat a POST. */
      }
    }
    return false
  }

  const prepare: Prepare = async (pair, row, timing = new ExecutionTiming(pair.confirmed)) => {
    const {
      condition,
      market,
      quote: { q, i },
      game,
    } = pair.confirmed
    const { maxBookAgeMs } = pair.config
    const token = row.tokens?.[1 - i]
    check(
      /^0x[0-9a-f]{64}$/i.test(condition) &&
        row.conditionId === condition &&
        game === row.slug &&
        market === row.id &&
        row.tokens &&
        token &&
        /^\d+$/.test(token) &&
        row.matched &&
        row.auditReady &&
        !row.blocked,
      '关联市场未核验',
    )
    timing.enter('checks')
    const pid = row.predictTokens?.[i]
    check(pid && /^\d+$/.test(pid), '盘口规则、方向或交易状态已变化')
    const quantity = Number(formatEther(marketSize(q, row.bps)))
    const predictAsks = (book: Book) => (i === 0 ? book.asks : predictNoAsks(book.bids))
    // Capture the trigger synchronously. WS depth can change while the requests are in flight.
    const wsPredict = live?.predict.get(market)
    const wsPoly = live?.poly.books.get(token)
    const askVersion = wsPoly?.askVersion
    if (wsPredict && wsPoly) {
      timing.ws = {
        predict: depthTrace(
          predictAsks(wsPredict.book),
          quantity,
          wsPredict.book.updateTimestampMs,
          wsPredict.received,
        ),
        poly: depthTrace(Array.from(wsPoly.levels), q, wsPoly.timestamp, wsPoly.received),
      }
    }
    const requested = Date.now()
    const books = timing.measure('books', () =>
      Promise.all([
        timing.measure('predictBook', async () => ({
          book: await predict<Book>('markets/' + market + '/orderbook'),
          received: Date.now(),
        })),
        timing.measure('polyBook', async () => ({
          depth: await poly.getOrderBook(token),
          received: Date.now(),
        })),
      ]),
    )
    const preflight = timing.measure('preflight', () => {
      const marketRead = timing.measure('predictMarket', () => predict<Market>('markets/' + market))
      // Catalog identifiers only start read-only RPCs early. Revalidate every field before signing.
      const accountChecks = Promise.all([
        timing.measure('builder', getBuilder),
        row.predictFlags ?? marketRead,
      ]).then(async ([builder, { isNegRisk, isYieldBearing }]) => {
        check(
          typeof isNegRisk === 'boolean' && typeof isYieldBearing === 'boolean',
          '盘口规则、方向或交易状态已变化',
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

        const [approvals, prior] = await Promise.all([
          timing.measure('approvals', () =>
            builder.checkApprovals(
              builder.getApprovalSteps({ ...flags, operation: 'TRADE', side: PredictSide.BUY }),
            ),
          ),
          timing.measure('holding', () => holding(ctf, pid)),
        ])
        check(approvals.length && approvals.every((a) => a.satisfied), 'Predict 登录或买入授权未通过')
        return { builder, flags, ctf, prior }
      })
      return Promise.all([
        marketRead,
        accountChecks,
        timing.measure('auth', authToken),
        timing.measure('polyMarket', () => poly.getClobMarketInfo(condition)),
        timing.measure('polyBalance', () => poly.getBalanceAllowance({ asset_type: AssetType.COLLATERAL })),
        timing.measure('gamma', () =>
          fetch('https://gamma-api.polymarket.com/markets?condition_ids=' + condition, {
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
          }).then(async (r) => {
            check(r.ok, 'Gamma 复核失败')
            return (await r.json()) as Gamma[]
          }),
        ),
        timing.measure('predictBalance', async () => (await getBuilder()).balanceOf('USDT', account)),
      ])
    })
    const [
      [{ book, received: pReceived }, { depth, received: cReceived }],
      [m, { builder, flags, ctf, prior }, jwt, info, collateral, gamma, balance],
    ] = await Promise.all([books, preflight])
    const pAt = Number(book.updateTimestampMs),
      cAt = Number(depth.timestamp)
    timing.bookSkewMs = Math.abs(pAt - cAt)
    const pAsks = predictAsks(book)
    const cAsks = depth.asks.map((l): [number, number] => [Number(l.price), Number(l.size)])
    timing.rest = {
      predict: depthTrace(pAsks, quantity, pAt, pReceived),
      poly: depthTrace(cAsks, q, cAt, cReceived),
    }
    const g = gamma[0]
    const outcome = m.outcomes.find((o) => o.indexSet === i + 1)
    check(
      gamma.length === 1 &&
        g.version === row.protocol &&
        ['v1', 'v2'].includes(g.version ?? '') &&
        m.id === market &&
        m.isNegRisk === flags.isNegRisk &&
        m.isYieldBearing === flags.isYieldBearing &&
        outcome?.onChainId === pid &&
        outcome.name === row.labels[i] &&
        m.categorySlug === game &&
        m.question === row.question &&
        m.tradingStatus === 'OPEN' &&
        (m.speedBump?.liveDelayMs ?? 0) === (row.delay ?? 0) &&
        (g.secondsDelay ?? 0) * 1000 === (row.polyDelayMs ?? 0) &&
        pair.confirmed.predict === (row.directions ?? row.labels)[i] &&
        pair.confirmed.poly === (row.directions ?? row.labels)[1 - i] &&
        JSON.stringify(matchMarket(m, g)) === JSON.stringify(row.tokens) &&
        info.c.toLowerCase() === condition &&
        info.t.length === 2 &&
        row.tokens.every((id, index) =>
          info.t.some(
            (t) =>
              t?.t === id &&
              !!t.o &&
              t.o.trim().toLowerCase() === row.polyOutcomes?.[index]?.trim().toLowerCase(),
          ),
        ) &&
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
    timing.enter('reprice')
    const now = Date.now()
    const expires = Math.min(requested, pAt, cAt) + maxBookAgeMs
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
      expires > now &&
        synchronized(pReceived, cReceived, now, pair.config) &&
        synchronized(pAt, cAt, Math.max(pReceived, cReceived), pair.config, 250),
      `盘口过期或不同步 · Predict ${now - pAt}ms · Poly ${now - cAt}ms · 时间差 ${Math.abs(pAt - cAt)}ms`,
    )
    check(
      Math.max(0, ...book.bids.map(([p]) => p)) < Math.min(1, ...book.asks.map(([p]) => p)) &&
        Math.max(0, ...depth.bids.map((l) => Number(l.price))) <
          Math.min(1, ...depth.asks.map((l) => Number(l.price))),
      '复查盘口交叉',
    )
    let cost: ReturnType<typeof orderCost>
    try {
      cost = orderCost(q, m.feeRateBps, rate, pAsks, cAsks)
      const { costCap } = cost
      timing.costCap = costCap
      check(
        withinLimits(q, costCap, pair.config),
        '最差成交价格不达标 · 成本上限 $' +
          costCap.toFixed(6) +
          ' / $' +
          pair.config.maxTotalUsd +
          ' · 保守收益率 ' +
          capRoi(q, costCap).toFixed(4) +
          '% / ' +
          pair.config.minRoiPercent +
          '%',
      )
    } catch (error) {
      // Only rejected quotes with validated, worse Poly liquidity warrant a resubscription.
      const ws = timing.ws?.poly
      const rest = timing.rest.poly
      const tick = Number(depth.tick_size)
      if (
        error instanceof Blocked &&
        live &&
        askVersion != null &&
        ws?.worst != null &&
        ws.avg != null &&
        tick > 0 &&
        cAsks.every(([p, n]) => p > 0 && p < 1 && n > 0 && Number.isFinite(n)) &&
        (rest.worst == null ||
          rest.avg == null ||
          Math.max(rest.worst - ws.worst, rest.avg - ws.avg) + 1e-9 >= tick)
      ) {
        timing.polyResync = live.invalidatePoly(token, askVersion, cAt)
      }
      throw error
    }
    const { gross, amounts, price, notional, polyCap, costCap } = cost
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
    check(
      allowance &&
        BigInt(allowance) >= polyCap &&
        BigInt(collateral.balance) >= polyCap &&
        balance >= amounts.makerAmount,
      '可用余额或交易授权不足',
    )
    timing.enter('sign')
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
      timing.measure('predictSign', () => builder.signTypedDataOrder(typed)),
      timing.measure('polySign', () =>
        poly.createOrder(
          { side: Side.BUY, tokenID: token, price, size: q },
          { version: g.version === 'v2' ? 3 : 2, negRisk: depth.neg_risk },
        ),
      ),
    ])
    check(
      polyOrder.tokenId === token &&
        BigInt(polyOrder.takerAmount) === parseUnits(String(q), 6) &&
        BigInt(polyOrder.makerAmount) === notional &&
        polyOrder.maker.toLowerCase() === funder.toLowerCase(),
      'Poly 签名金额或账户不匹配',
    )
    // Preserve FOK and deferExec=false. The high-level SDK waits for transaction
    // hashes before returning orderID. Record the raw receipt first, then verify fills.
    check(isV2Order(polyOrder), 'Poly 签名版本异常')
    const body = JSON.stringify(orderToJsonV2(polyOrder, polyCreds.key, OrderType.FOK, false, false))
    const headers = await timing.measure('polyHeaders', () =>
      createL2Headers(signer, polyCreds, { method: 'POST', requestPath: '/order', body }),
    )
    const context: ReceiptContext = {
      account,
      funder,
      market,
      condition,
      hash,
      ctf,
      pid,
      token,
      q,
      prior: String(prior),
      gross: String(gross),
    }
    return {
      context,
      expires,
      costCap,
      predictHash: hash,
      predict: {
        send: async () => {
          const data = await predict<{ orderId: string; orderHash: string }>('orders', jwt, {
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
        verify: (id) => verify(context, 'predict', id),
      },
      poly: {
        send: async () => {
          const response = await fetch(options.host + '/order', {
            method: 'POST',
            redirect: 'error',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body,
            signal: AbortSignal.timeout(19000),
          })
          check(response.ok, 'Poly 请求失败 ' + response.status)
          const r = (await response.json()) as OrderResponse
          check(r.success === true && r.orderID, 'Poly 未返回成功回执')
          return r.orderID
        },
        verify: (id) => verify(context, 'poly', id),
      },
    }
  }
  return Object.assign(prepare, {
    reconcile,
    warmup: async () => {
      await authToken()
    },
  })
}
