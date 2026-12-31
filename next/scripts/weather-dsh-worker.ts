import { readDshOrderConfig } from '../weather-analysts/order-config'
import { existsSync } from 'node:fs'
import { DshOrderJournal } from '../weather-analysts/order-journal'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import Database from 'better-sqlite3'
import { setTimeout as sleep } from 'node:timers/promises'
import { fetchClobOrderBook } from '../services/polymarket/order-book'
import { cities } from '../weather-entry/cities'
import { readWeatherEntryConfig } from '../weather-entry/config'
import { cityClock, WeatherBackend } from '../weather-mcp/backend'
import { DSH_INPUT_VERSION, cityDayRecord, type CityDayRecord } from '../weather-analysts/record'
import { atomicJson, dayFile, dshStopped, jsonFile, readDay, root } from '../weather-analysts/files'
import { publishEntry } from '../weather-analysts/entry-decision'
import { analyze, AnalystReplyError } from '../weather-analysts/model'
import { buildMarketContext, readStandardGate } from '../weather-analysts/market-context'
import { MarketWatch, resolveWatchPlans, sampleMarket, type WatchMarket } from '../weather-analysts/market-watch'
import { reviewReports, type DshReport } from '../weather-analysts/metar'
import { weatherConflict } from '../weather-analysts/weather-conflict'

type City = (typeof cities)[number]
type Run = CityDayRecord['analysts']['dsh'][number]
type StandardGate = Awaited<ReturnType<typeof readStandardGate>>
type Card = {
  city: { id: number }
  date: string
  eventId: string | null
  eventClosed: boolean
  allMarkets: ({
    conditionId?: string
    signingVersion?: 2 | 3
    id?: string
    yesPrice: number | null
    volume?: number | null
    liquidity?: number | null
  } & WatchMarket)[]
  metarRows: DshReport[]
  taf: unknown
  dataQuality?: { marketFetchedAt?: string | null; metarStaleFallback?: boolean }
  errors: string[]
}
const backend = new WeatherBackend()
const origin = process.env.WEATHER_API_BASE_URL || 'http://127.0.0.1:3000'
const iso = () => new Date().toISOString()
const busy = new Set<number>()
let stopping = false
const orderConfig = readDshOrderConfig()
const triggerAskCents = Number(process.env.WEATHER_DSH_TRIGGER_ASK_CENTS ?? 80)
if (!(triggerAskCents > 0 && triggerAskCents < 100)) throw new Error('invalid WEATHER_DSH_TRIGGER_ASK_CENTS')
const activeOrders = new Set<string>()
let orderJournal: DshOrderJournal | undefined
let enabledSince = Date.now()

async function tradeFirstBuy(day: CityDayRecord, card: Card, publishedId?: string) {
  if (orderConfig.enabled && orderJournal && !dshStopped(day.cityId, day.marketDate)) {
    const { submitFirstDshBuy } = await import('../weather-analysts/first-buy')
    await submitFirstDshBuy(day, card.allMarkets, orderJournal, orderConfig, activeOrders, enabledSince, undefined, publishedId)
  }
}
async function save(day: CityDayRecord) {
  await atomicJson(dayFile(day.cityId, day.marketDate), cityDayRecord.parse(day))
}
function clockState(city: City, now = new Date()) {
  const clock = cityClock(city.timezone, now)
  return { timezone: clock.timezone, localDate: clock.localDate, localTime: clock.localTime, utc: now.toISOString() }
}
// 报文时刻与到达时刻不是同一概念：这里只显式给出可核对的老化程度和预计出报日程。
function metarState(card: Card, city: City) {
  const newest = card.metarRows[0]
  const reported = newest ? Date.parse(newest.observedAtUtc) : NaN
  const measured = card.metarRows.filter((row): row is typeof row & { tempC: number } => typeof row.tempC === 'number')
  const highest = measured.reduce<(typeof measured)[number] | null>((best, row) => best === null || row.tempC > best.tempC ? row : best, null)
  return {
    expectedReportMinutesUtc: city.metarReportMinutes,
    scheduleNote: '预计出报时刻只表示日程，不保证发布或到达；定时复看只能作为兜底。',
    newestObservedAtUtc: newest?.observedAtUtc ?? null,
    newestObservedAtLocal: newest?.observedAtLocal ?? null,
    newestTempC: newest?.tempC ?? null,
    newestAgeSeconds: Number.isFinite(reported) ? Math.max(0, Math.round((Date.now() - reported) / 1000)) : null,
    highestObservedC: highest?.tempC ?? null,
    highestObservedAtLocal: highest?.observedAtLocal ?? null,
    samples: card.metarRows.length,
    timeBasisNote: 'observedAtUtc 目前沿用上游 reportTime；观测时间与发布时间尚未分开提供。',
  }
}
// 同一城市日的既有判断必须被继承和验证，而不是每轮另起一篇总结。
type SnapshotBucket = {
  label: string
  displayYesPriceCents: number | null
  book: { bestBidCents: number | null; bestAskCents: number | null; spreadCents?: number | null } | null
}
type Snapshot = {
  clock?: { localTime?: string }
  market?: { buckets?: SnapshotBucket[] }
  metar?: { highestObservedC?: number | null; newestObservedAtUtc?: string | null }
}
// 由代码计算上一轮快照到本轮的变化，避免模型自己拿两次快照做跨口径比较。
function snapshotDelta(previousId: string | null, previous: Snapshot | null, current: {
  clock: ReturnType<typeof clockState>
  market: { buckets: SnapshotBucket[] }
  metar: ReturnType<typeof metarState>
}) {
  if (!previousId || !previous) return null
  const before = new Map((previous.market?.buckets ?? []).map((bucket) => [bucket.label, bucket]))
  return {
    sinceRunId: previousId,
    sinceLocalTime: previous.clock?.localTime ?? null,
    leader: { from: previous.market?.buckets?.[0]?.label ?? null, to: current.market.buckets[0]?.label ?? null },
    highestObservedC: { from: previous.metar?.highestObservedC ?? null, to: current.metar.highestObservedC },
    latestMetar: { from: previous.metar?.newestObservedAtUtc ?? null, to: current.metar.newestObservedAtUtc },
    buckets: current.market.buckets.map((bucket) => {
      const old = before.get(bucket.label)
      return {
        label: bucket.label,
        displayCents: { from: old?.displayYesPriceCents ?? null, to: bucket.displayYesPriceCents },
        bidCents: { from: old?.book?.bestBidCents ?? null, to: bucket.book?.bestBidCents ?? null },
        askCents: { from: old?.book?.bestAskCents ?? null, to: bucket.book?.bestAskCents ?? null },
        spreadCents: { from: old?.book?.spreadCents ?? null, to: bucket.book?.spreadCents ?? null },
      }
    }),
    note: 'display、bid、ask 分开比较，不得跨口径；display 变化不能证明买盘方向。',
  }
}
function priorCognition(runs: Run[]) {
  const completed = runs.flatMap((run) => run.outcome.status === 'completed' && run.outcome.inputVersion === DSH_INPUT_VERSION
    ? [{
      at: run.wokeAt,
      phase: run.outcome.phase,
      judgment: run.outcome.judgment,
      nextAction: run.outcome.nextAction,
      cognition: run.outcome.cognition ?? null,
      entryDecision: run.outcome.entryDecision ?? null,
    }]
    : [])
  const latest = [...completed].reverse().find((item) => item.cognition)?.cognition ?? null
  return {
    rule: 'latest 是同一城市日最新的结构化市场认知；本轮必须在其上更新，验证或推翻 beliefs，不能重写一篇互不相关的总结。',
    latest,
    previousEntryDecision: completed.at(-1)?.entryDecision ?? null,
    recent: completed.slice(-3).map(({ at, phase, judgment, nextAction }) => ({ at, phase, judgment, nextAction })),
  }
}
async function readReviewAsk(markets: Card['allMarkets']) {
  const tokens = new Set(markets.flatMap(m => m.acceptingOrders === true && m.yesTokenId ? [m.yesTokenId] : []))
  const books = await Promise.all(Array.from(tokens, token => fetchClobOrderBook(token, 1).catch(() => null)))
  const now = Date.now()
  const book = books.find(book => book?.bestAsk && book.bestAsk.price >= triggerAskCents / 100 &&
    book.freshness === 'recent' && now - Date.parse(book.bookTimestampUtc) <= book.maxAgeMs)
  if (!book?.bestAsk) return null
  return { label: markets.find(m => m.yesTokenId === book.tokenId)?.label, token: book.tokenId,
    askCents: Number((book.bestAsk.price * 100).toFixed(2)), bookAt: book.bookTimestampUtc, observedAt: book.fetchedAtUtc }
}
async function review(city: City, source: Card, watch?: MarketWatch) {
  const nowAtPoll = new Date()
  if (!source.eventId || !/^\d+$/.test(source.eventId) || source.eventClosed ||
      source.date !== cityClock(city.timezone, nowAtPoll).localDate || source.dataQuality?.metarStaleFallback) return

  if (dshStopped(city.id, source.date)) return
  // Gate both pending order checks and every wake path on the same local-day evidence.
  const metarRows = reviewReports(source.metarRows, city.airportCode, city.timezone, source.date, nowAtPoll.getTime())
  if (!metarRows.length) return
  const card = { ...source, metarRows }
  const day =
    (await readDay(city.id, card.date)) ??
    ({
      version: 1,
      cityId: city.id,
      eventId: card.eventId,
      timezone: city.timezone,
      marketDate: card.date,
      analysts: { mastra: [], dsh: [] },
    } as CityDayRecord)
  if (day.eventId !== card.eventId) throw new Error('同城日事件 ID 变化')
  await tradeFirstBuy(day, card)
  const runs = day.analysts.dsh
  const last = runs.at(-1)
  const outcome = last?.outcome
  if (outcome?.status === 'running') {
    last!.outcome = { status: 'failed', finishedAt: iso(), error: '后台重启，原执行中断' }
    await save(day)
    return
  }
  const previous = outcome?.status === 'completed' ? outcome.nextReview : null
  const waitingForSettlement = outcome?.status === 'completed' && (outcome.phase === '机会已结束' || outcome.phase === '等待结算') && !previous
  const now = Date.now()
  const ready = watch?.alerts(now, last?.id, false, waitingForSettlement) ?? []
  const pending = watch?.alerts(now, last?.id, true, waitingForSettlement) ?? []
  const urgent = pending.some(alert => alert.kind === '同站实测越过热门档上界')
  const snapshotFile = (id: string) => path.join(root, 'inputs', day.eventId, id + '.json')
  let alerts = pending
  let trigger: Run['trigger'] = 'start'
  let reason = '新市场日'
  if (last && outcome) {
    if (last.trigger === 'settlement' && outcome.status === 'completed') return
    if (outcome.status === 'failed') {
      if (now - Date.parse(outcome.finishedAt) < 300000) return
      alerts = [...(last.marketAlerts ?? []), ...pending]
      trigger = 'recovery'
      reason = '失败后重试'
    } else if (ready.length || urgent) {
      trigger = 'market'
      reason = alerts.map(alert => alert.label + ' ' + alert.kind).join('、')
    } else if (pending.length) {
      return
    } else if (previous?.booking.status === 'confirmed' && Date.parse(previous.dueAt) <= now) {
      trigger = 'timer'
      reason = '预约到时 · ' + previous.purpose
    } else {
      if (waitingForSettlement) return
      const prior = await jsonFile(snapshotFile(last.id))
      // A parked market has no timer. New evidence can invalidate the reason it was parked.
      const watches = outcome.wakeOn ?? previous?.wakeEarlierIf ?? ['METAR', 'LEADER']
      if (
        watches.includes('METAR') &&
        prior &&
        card.metarRows[0]?.observedAtUtc &&
        Date.parse(card.metarRows[0].observedAtUtc) > (Date.parse(prior.card?.metarRows?.[0]?.observedAtUtc ?? '') || 0)
      ) {
        trigger = 'weather'
        reason = '新机场报文'
      } else if (
        watches.includes('LEADER') &&
        card.allMarkets[0]?.label &&
        prior?.card?.allMarkets?.[0]?.label && card.allMarkets[0].label !== prior.card.allMarkets[0].label
      ) {
        trigger = 'market'
        reason = '领先档发生变化'
      } else return
    }
  }
  const reviewAsk = await readReviewAsk(card.allMarkets)
  if (!reviewAsk || cityClock(city.timezone, new Date()).localDate !== card.date) return
  if (!last) {
    const observed = cityClock(city.timezone, new Date(reviewAsk.observedAt))
    reason = `${observed.localTime} 首次观察到卖一达标：${reviewAsk.label} ${reviewAsk.askCents}¢（门槛 ${triggerAskCents}¢）`
  }
  const run: Run = {
    id: randomUUID(),
    wokeAt: iso(),
    reason,
    trigger,
    previousPlanRunId: previous && last ? last.id : null,
    ...(alerts.length ? { marketAlerts: alerts } : {}),
    outcome: { status: 'running' },
  }
  if (dshStopped(city.id, card.date)) return
  runs.push(run)
  await save(day)
  watch?.acknowledge(pending)
  try {
    const standardRequest = readStandardGate({ cityId: city.id, date: card.date, origin })
    const [nwp, standard, marketResult] = await Promise.all([
      backend.nwpPeaks(city.id).catch(() => ({ error: '预报数据不可用' })),
      standardRequest,
      standardRequest.then(gate => {
        const label = (gate.available && gate.candidate) || reviewAsk.label
        const spreadCapCents = gate.available ? gate.spreadCapCents ?? undefined : undefined
        return buildMarketContext({
          markets: card.allMarkets, timezone: city.timezone,
          gateCandidate: label ? { label, spreadCapCents } : undefined,
        })
      }).catch((error: unknown) => ({
        error: error instanceof Error ? error.message : '市场证据构建失败',
      })),
    ])
    const market = 'error' in marketResult
      ? {
        error: marketResult.error,
        gaps: [{ priority: 'P0', text: `真实盘口与历史证据构建失败（${marketResult.error}）` }],
      }
      : marketResult
    const metar = metarState(card, city)
    const clock = clockState(city)
    if (clock.localDate !== card.date) throw new AnalystReplyError('当地市场日已结束，取消本轮分析')
    const lastCompleted = runs.findLast(item => item.outcome.status === 'completed' && item.outcome.inputVersion === DSH_INPUT_VERSION)
    const previousSnapshot = lastCompleted
      ? await readFile(path.join(root, 'inputs', day.eventId, lastCompleted.id + '.json'), 'utf8')
        .then((body) => JSON.parse(body) as Snapshot)
        .catch(() => null)
      : null
    const marketBuckets = 'buckets' in market ? market.buckets : null
    const priceChecks = standard.available && marketBuckets
      ? {
          method: '同一档位的生产快照卖一与 CLOB bestAsk 对比；仅用于发现矛盾，不用于选择价格。',
          mismatches: standard.buckets.flatMap((bucket) => {
            if (bucket.askCents === null) return []
            const clob = marketBuckets.find((item) => item.label === bucket.label)
            const other = clob?.book?.bestAskCents ?? null
            if (other === null) return []
            const deltaCents = Number((other - bucket.askCents).toFixed(2))
            return Math.abs(deltaCents) > 1
              ? [{ label: bucket.label, productionAskCents: bucket.askCents, clobAskCents: other, deltaCents }]
              : []
          }),
        }
      : null
    const input = {
      reviewAsk,
      card: {
        allMarkets: card.allMarkets.map(({ label, yesPrice, acceptingOrders }) => ({ label, yesPrice, acceptingOrders })),
        metarRows: card.metarRows,
        dataQuality: card.dataQuality,
      },
      marketAlerts: alerts.filter(alert => alert.kind !== '盘口流动性下降').map(alert => ({
        ...alert,
        quotes: alert.quotes.map(({ token, label, at, bid, ask }) => ({ token, label, at, bid, ask })),
      })),
      nwp,
      metar,
      clock,
      pricing: {
        display: 'Gamma displayYesPriceCents：只用于排序和叙述，不得当作买盘/卖盘证据。',
        bid: 'CLOB bestBidCents：判断买方强度的唯一价格；比较买盘必须 bid 对 bid。',
        ask: 'CLOB bestAskCents：判断可成交价/卖方强度的唯一价格。',
        rule: 'display 与 bid/ask 不能混算；display 下跌不等于买方撤退。',
      },
      standard,
      priceChecks,
      market,
      delta: 'error' in market ? null : snapshotDelta(lastCompleted?.id ?? null, previousSnapshot, { clock, market, metar }),
      prior: priorCognition(runs),
      at: iso(),
      reason,
    }
    await atomicJson(snapshotFile(run.id), input)
    const checkActive = () => {
      if (dshStopped(city.id, card.date)) throw new AnalystReplyError('人工停止当日 DSH，本轮结果已作废')
    }
    checkActive()
    const d = await analyze(day.eventId, input, run.id, checkActive)
    checkActive()
    const finishedAt = iso()
    if (cityClock(city.timezone, new Date(finishedAt)).localDate !== card.date)
      throw new AnalystReplyError('分析期间已跨当地市场日，丢弃本轮结果')
    const conditions = d.marketWatches ?? []
    const marketWatches = resolveWatchPlans(conditions, card.allMarkets, Date.parse(finishedAt))
    const decision = d.entryDecision
    const evidenceBucket = decision.action === 'BUY_YES' ? marketBuckets?.find(b => b.label === decision.label) : null
    run.outcome = {
      status: 'completed',
      finishedAt,
      inputVersion: DSH_INPUT_VERSION,
      phase: d.phase,
      judgment: d.judgment,
      gaps: marketWatches.length === conditions.length ? d.gaps : [...d.gaps, 'P1 部分 DSH 监控条件无法匹配唯一、开放的 YES 档位'],
      evidence: d.facts.map((fact) => ({
        source: '城市快照',
        reference: run.id,
        availableAt: input.at,
        fact,
      })),
      nextAction: d.nextAction,
      cognition: d.cognition && { ...d.cognition, phase: d.phase },
      entryDecision: decision.action === 'BUY_YES' && (d.cognition?.opportunity.state !== 'open' || d.phase !== '方向形成中' ||
        !d.facts.length || evidenceBucket?.book?.freshness !== 'recent' || !evidenceBucket.history60m?.trajectory)
        ? { action: 'WAIT', reason: '本轮缺少候选档的有效行情或认知，或已停止复看' }
        : publishEntry(decision, card.allMarkets, input.at, Date.parse(finishedAt), evidenceBucket?.dshHistory30m),
      marketWatches,
      wakeOn: d.wakeOn,
      attention: lastCompleted && d.facts.length > 0 ? d.attention ?? undefined : undefined,
      // Pausing the timer still leaves independent events and explicit watches active.
      nextReview: d.phase === '机会已结束' || !d.timer ? null : {
        purpose: d.timer.reason,
        dueAt: new Date(Date.parse(finishedAt) + d.timer.minutes * 60000).toISOString(),
        wakeEarlierIf: d.wakeOn,
        booking: { status: 'confirmed', receipt: run.id },
      },
    }
  } catch (e) {
    run.outcome = {
      status: 'failed',
      finishedAt: iso(),
      error: e instanceof AnalystReplyError ? e.message : e instanceof Error ? e.name + '：模型或数据处理失败' : '执行失败',
    }
    console.error('DSH review failed', city.id, run.id, run.outcome.error)
  }
  await save(day)
  await tradeFirstBuy(day, card, run.id)
}
async function sampleCity(city: City, card: Card, watch: MarketWatch) {
  const day = await readDay(city.id, card.date)
  const last = day?.eventId === card.eventId ? day?.analysts.dsh.at(-1) : undefined
  if (last?.trigger === 'settlement' && last.outcome.status === 'completed') return
  const plans = last?.outcome.status === 'completed'
    ? (last.outcome.marketWatches ?? []).filter(plan => plan.expiresAt > Date.now()).map(plan => ({ ...plan, runId: last.id }))
    : []
  const rankAt = Date.parse(card.dataQuality?.marketFetchedAt ?? '')
  if (card.dataQuality && (!Number.isFinite(rankAt) || Math.abs(Date.now() - rankAt) > 90_000)) {
    watch.resetContinuity()
    return
  }
  const [books, standard] = await Promise.all([
    sampleMarket(card.allMarkets, plans),
    readStandardGate({ cityId: city.id, date: card.date, origin }),
  ])
  const trading = readWeatherEntryConfig()
  const now = Date.now()
  const standardAt = Date.parse(standard.available ? standard.asOf ?? '' : '')
  const useStandardBand = standard.available && standardAt >= now - 45_000 && standardAt <= now + 1000
  const leader = watch.sample(card.allMarkets, books, now, {
    priceBand: {
      threshold: useStandardBand ? standard.thresholdCents : Number((city.threshold * 100).toFixed(2)),
      cap: useStandardBand ? standard.maxPriceCents
        : trading.invalid.includes('WEATHER_ENTRY_MAX_PRICE_CENTS') ? null : Number((trading.maxPrice * 100).toFixed(2)),
    },
    standard,
    plans,
  })
  if (!leader || leader.bid === null || card.dataQuality?.metarStaleFallback) return
  const conflict = weatherConflict({
    market: card.allMarkets[0], airport: city.airportCode, timezone: city.timezone,
    date: card.date, reports: card.metarRows, now,
  })
  if (!conflict || day?.analysts.dsh.some(run => run.marketAlerts?.some(alert =>
    alert.kind === '同站实测越过热门档上界' && alert.quotes[0]?.token === leader.token && alert.detail === conflict.detail))) return
  watch.report({
    kind: '同站实测越过热门档上界', label: leader.label, detectedAt: now,
    quotes: [leader], detail: conflict.detail,
  }, leader.token + '/' + conflict.key, Infinity)
}
async function settle(city: City, date: string) {
  const day = await readDay(city.id, date)
  if (!day) return
  const last = day.analysts.dsh.at(-1)
  if (last?.trigger === 'settlement' && last.outcome.status === 'completed') return
  const response = await fetch('https://gamma-api.polymarket.com/events/' + encodeURIComponent(day.eventId), {
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw new Error('结算源不可用')
  const e = await response.json()
  if (String(e.id) !== day.eventId || !e.closed || !Number.isFinite(Date.parse(e.closedTime))) return
  const winners = e.markets.filter((m: { outcomes: string; outcomePrices: string }) => {
    const labels = JSON.parse(m.outcomes) as string[]
    return Number(JSON.parse(m.outcomePrices)[labels.findIndex((v) => v.toLowerCase() === 'yes')]) === 1
  })
  if (winners.length !== 1) throw new Error('结算赢家校验失败')
  if (last?.outcome.status === 'running')
    last.outcome = { status: 'failed', finishedAt: iso(), error: '结算前执行中断' }
  const at = iso()
  day.analysts.dsh.push({
    id: randomUUID(),
    trigger: 'settlement',
    reason: '已核验市场实际关闭和唯一赢家',
    wokeAt: at,
    previousPlanRunId: last?.outcome.status === 'completed' && last.outcome.nextReview ? last.id : null,
    outcome: {
      status: 'completed',
      finishedAt: at,
      phase: '已结算',
      judgment: String(winners[0].groupItemTitle),
      gaps: [],
      evidence: [
        { source: 'Gamma', reference: day.eventId, availableAt: at, fact: '实际关闭 ' + e.closedTime },
      ],
      nextAction: '归档',
      nextReview: null,
    },
  })
  await save(day)
}
async function main() {
  const { analysisEnabled } = orderConfig
  if (analysisEnabled && !process.env.DEEPSEEK_API_KEY) throw new Error('缺少 DEEPSEEK_API_KEY')
  await mkdir(root, { recursive: true })
  const lock = new Database(path.join(root, 'owner.sqlite'))
  lock.exec('BEGIN EXCLUSIVE')
  process.on('SIGTERM', () => {
    stopping = true
  })
  process.on('SIGINT', () => {
    stopping = true
  })
  const orderPath = path.join(root, 'entry-orders.sqlite')
  const orderDb = orderConfig.enabled || existsSync(orderPath) ? new Database(orderPath) : undefined
  if (orderDb) {
    orderJournal = new DshOrderJournal(orderDb)
    orderDb.exec('CREATE TABLE IF NOT EXISTS dsh_activation (id INTEGER PRIMARY KEY, since INTEGER NOT NULL)')
    if (orderConfig.enabled) {
      orderDb.prepare('INSERT OR IGNORE INTO dsh_activation VALUES (1, ?)').run(enabledSince)
      enabledSince = Number(orderDb.prepare('SELECT since FROM dsh_activation WHERE id = 1').pluck().get())
    } else orderDb.exec('DELETE FROM dsh_activation')
  }
  let reconciliation: Promise<void> | undefined
  let nextReconcile = 0
  const audited = new Map<number, number>()
  const watches = new Map<number, { date: string; eventId: string; watch: MarketWatch }>()
  let cursor = 0
  while (!stopping) {
    if (orderJournal && !reconciliation && Date.now() >= nextReconcile) {
      const journal = orderJournal
      nextReconcile = Date.now() + 30_000
      reconciliation = import('../weather-entry/execution').then(async ({ reconcile }) => {
        await reconcile(journal, (event, fields = {}) => journal.recordEvent(iso(), 'dsh-reconcile', event, fields), activeOrders)
        journal.pruneEvents()
      })
        .catch(() => console.error('DSH order reconciliation failed')).finally(() => { reconciliation = undefined })
    }
    let error: string | null = null
    try {
      const response = await fetch(new URL('/api/weather-dashboard?scope=entry', origin), {
        signal: AbortSignal.timeout(30000),
      })
      if (!response.ok) throw new Error('天气接口不可用')
      const data = (await response.json()) as { cards: Card[] }
      // Sample even while both model slots are occupied.
      if (analysisEnabled) await Promise.all(cities.map(async city => {
        const card = data.cards.find(c => c.city.id === city.id)
        const active = watches.get(city.id)
        const today = cityClock(city.timezone, new Date()).localDate
        if (!card?.eventId || !/^\d+$/.test(card.eventId) || card.date !== today || card.eventClosed) {
          if (card?.eventClosed || (active && active.date !== today)) watches.delete(city.id)
          else active?.watch.resetContinuity()
          return
        }
        if (dshStopped(city.id, today)) {
          watches.delete(city.id)
          return
        }
        const watch = active?.date === card.date && active.eventId === card.eventId ? active.watch : new MarketWatch()
        watches.set(city.id, { date: card.date, eventId: card.eventId, watch })
        await sampleCity(city, card, watch).catch(error => {
          watch.resetContinuity()
          console.error('DSH market sampling failed', city.id, error instanceof Error ? error.name : 'unknown')
        })
      }))
      const now = Date.now()
      const priority = (city: City) => watches.get(city.id)?.watch.priority(now) ?? 0
      const ordered = [...cities.slice(cursor), ...cities.slice(0, cursor)].sort((a, b) => priority(b) - priority(a))
      for (const city of ordered) {
        if (busy.size >= 2) break
        if (busy.has(city.id)) continue
        const card = data.cards.find((c) => c.city.id === city.id)
        if (!card) continue
        cursor = (cities.indexOf(city) + 1) % cities.length
        busy.add(city.id)
        void (async () => {
          if (Date.now() - (audited.get(city.id) ?? 0) > 300000) {
            const dates = await readdir(path.join(root, String(city.id))).catch(
              (e: NodeJS.ErrnoException) => {
                if (e.code === 'ENOENT') return []
                throw e
              },
            )
            for (const name of dates.filter((n) => /^\d{4}-\d\d-\d\d\.json$/.test(n))) {
              if (name.slice(0, 10) !== card.date || card.eventClosed)
                await settle(city, name.slice(0, 10)).catch((e) =>
                  console.error('DSH settlement pending', city.id, name, e.message),
                )
            }
            audited.set(city.id, Date.now())
          }
          if (analysisEnabled) await review(city, card, watches.get(city.id)?.watch)
        })()
          .catch((e) => console.error('DSH city', city.id, e.message))
          .finally(() => busy.delete(city.id))
      }
    } catch {
      for (const { watch } of Array.from(watches.values())) watch.resetContinuity()
      error = '天气接口不可用'
    }
    await atomicJson(path.join(root, 'heartbeat.json'), { at: iso(), error, analysisEnabled })
    if (!stopping) await sleep(15000)
  }
  while (busy.size) await sleep(200)
  await reconciliation
  orderDb?.close()
  lock.close()
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
