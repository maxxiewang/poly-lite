import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import Database from 'better-sqlite3'
import { setTimeout as sleep } from 'node:timers/promises'
import { cities } from '../weather-entry/cities'
import { readWeatherEntryConfig } from '../weather-entry/config'
import { cityClock, WeatherBackend } from '../weather-mcp/backend'
import { cityDayRecord, type CityDayRecord } from '../weather-analysts/record'
import { atomicJson, dayFile, jsonFile, readDay, root } from '../weather-analysts/files'
import { analyze, AnalystReplyError } from '../weather-analysts/model'
import { buildMarketContext, readStandardGate } from '../weather-analysts/market-context'
import { MarketWatch, resolveWatchPlans, sampleMarket, type WatchMarket } from '../weather-analysts/market-watch'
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
    id?: string
    yesPrice: number | null
    volume?: number | null
    liquidity?: number | null
  } & WatchMarket)[]
  metarRows: { observedAtUtc: string; observedAtLocal?: string; tempC?: number | null; rawText?: string }[]
  taf: unknown
  dataQuality?: { marketFetchedAt?: string | null; metarStaleFallback?: boolean }
  errors: string[]
}
const backend = new WeatherBackend()
const origin = process.env.WEATHER_API_BASE_URL || 'http://127.0.0.1:3000'
const iso = () => new Date().toISOString()
const busy = new Set<number>()
let stopping = false
async function save(day: CityDayRecord) {
  await atomicJson(dayFile(day.cityId, day.marketDate), cityDayRecord.parse(day))
}
function clockState(city: City, now = new Date()) {
  const clock = cityClock(city.timezone, now)
  return { timezone: clock.timezone, localDate: clock.localDate, localTime: clock.localTime, utc: now.toISOString() }
}
// 直接回答“现在还有没有落在原策略价格带里的档位”，不引入任何时间窗口。
function opportunityState(standard: StandardGate) {
  if (!standard.available) return { state: 'unknown' as const, note: standard.note }
  const threshold = standard.thresholdCents
  const cap = standard.maxPriceCents
  const sorted = [...standard.buckets].sort((left, right) => (right.askCents ?? -1) - (left.askCents ?? -1))
  const withAsk = sorted.filter((bucket): bucket is typeof bucket & { askCents: number } => bucket.askCents !== null)
  const eligible = threshold !== null && cap !== null
    ? withAsk.filter((bucket) => bucket.askCents >= threshold && bucket.askCents < cap)
    : []
  const best = sorted[0] ?? null
  return {
    state: 'ready' as const,
    thresholdCents: threshold,
    maxPriceCents: cap,
    bestAsk: best ? { label: best.label, askCents: best.askCents, reason: best.reason } : null,
    bestAskAtOrAboveCap: best && best.askCents !== null && cap !== null ? best.askCents >= cap : null,
    eligibleBuckets: eligible.map((bucket) => ({ label: bucket.label, askCents: bucket.askCents, minimumCents: bucket.minimumCents, samples: bucket.samples })),
    allBucketsWithAskAtOrAboveCap: withAsk.length > 0 && cap !== null && withAsk.every((bucket) => bucket.askCents >= cap),
  }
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
  book: { bestBidCents: number | null; bestAskCents: number | null } | null
  gates: { name: string; state: string }[] | null
}
type Snapshot = {
  clock?: { localTime?: string }
  market?: { buckets?: SnapshotBucket[] }
  metar?: { highestObservedC?: number | null }
  opportunity?: { state?: string }
}
// 由代码计算上一轮快照到本轮的变化，避免模型自己拿两次快照做跨口径比较。
function snapshotDelta(previousId: string | null, previous: Snapshot | null, current: {
  clock: ReturnType<typeof clockState>
  market: { buckets: SnapshotBucket[] }
  metar: ReturnType<typeof metarState>
  opportunity: ReturnType<typeof opportunityState>
}) {
  if (!previousId || !previous) return null
  const before = new Map((previous.market?.buckets ?? []).map((bucket) => [bucket.label, bucket]))
  return {
    sinceRunId: previousId,
    sinceLocalTime: previous.clock?.localTime ?? null,
    leader: { from: previous.market?.buckets?.[0]?.label ?? null, to: current.market.buckets[0]?.label ?? null },
    highestObservedC: { from: previous.metar?.highestObservedC ?? null, to: current.metar.highestObservedC },
    opportunity: { from: previous.opportunity?.state ?? null, to: current.opportunity.state },
    buckets: current.market.buckets.map((bucket) => {
      const old = before.get(bucket.label)
      return {
        label: bucket.label,
        displayCents: { from: old?.displayYesPriceCents ?? null, to: bucket.displayYesPriceCents },
        bidCents: { from: old?.book?.bestBidCents ?? null, to: bucket.book?.bestBidCents ?? null },
        askCents: { from: old?.book?.bestAskCents ?? null, to: bucket.book?.bestAskCents ?? null },
        gates: { from: old?.gates?.map((gate) => gate.state) ?? null, to: bucket.gates?.map((gate) => gate.state) ?? null },
      }
    }),
    note: 'display、bid、ask 分开比较，不得跨口径；display 变化不能证明买盘方向。',
  }
}
function priorCognition(runs: Run[]) {
  const completed = runs.flatMap((run) => run.outcome.status === 'completed'
    ? [{
      at: run.wokeAt,
      phase: run.outcome.phase,
      judgment: run.outcome.judgment,
      nextAction: run.outcome.nextAction,
      cognition: run.outcome.cognition ?? null,
    }]
    : [])
  const latest = [...completed].reverse().find((item) => item.cognition)?.cognition ?? null
  return {
    rule: 'latest 是同一城市日最新的结构化市场认知；本轮必须在其上更新，验证或推翻 beliefs，不能重写一篇互不相关的总结。',
    latest,
    recent: completed.slice(-3).map(({ at, phase, judgment, nextAction }) => ({ at, phase, judgment, nextAction })),
  }
}
async function review(city: City, card: Card, watch?: MarketWatch) {
  if (
    !card.eventId ||
    !/^\d+$/.test(card.eventId) ||
    card.eventClosed ||
    card.date !== cityClock(city.timezone, new Date()).localDate
  )
    return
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
  const runs = day.analysts.dsh
  const last = runs.at(-1)
  const outcome = last?.outcome
  if (outcome?.status === 'running') {
    last!.outcome = { status: 'failed', finishedAt: iso(), error: '后台重启，原执行中断' }
    await save(day)
    return
  }
  const previous = outcome?.status === 'completed' ? outcome.nextReview : null
  const now = Date.now()
  const ready = watch?.alerts(now, last?.id) ?? []
  const pending = watch?.alerts(now, last?.id, true) ?? []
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
      reason = '预约到时'
    } else {
      const prior = await jsonFile(snapshotFile(last.id))
      // A parked market has no timer. New evidence can invalidate the reason it was parked.
      const watches = previous?.wakeEarlierIf ?? ['METAR', 'LEADER']
      if (
        watches.includes('METAR') &&
        card.metarRows[0]?.observedAtUtc &&
        Date.parse(card.metarRows[0].observedAtUtc) > Date.parse(prior?.card?.metarRows?.[0]?.observedAtUtc ?? '')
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
  const run: Run = {
    id: randomUUID(),
    wokeAt: iso(),
    reason,
    trigger,
    previousPlanRunId: previous && last ? last.id : null,
    ...(alerts.length ? { marketAlerts: alerts } : {}),
    outcome: { status: 'running' },
  }
  runs.push(run)
  await save(day)
  watch?.acknowledge(pending)
  try {
    const trading = readWeatherEntryConfig()
    const maxPrice = trading.invalid.includes('WEATHER_ENTRY_MAX_PRICE_CENTS') ? null : trading.maxPrice
    const [nwp, standard, marketResult] = await Promise.all([
      backend.nwpPeaks(city.id).catch(() => ({ error: '预报数据不可用' })),
      readStandardGate({ cityId: city.id, date: card.date, origin }),
      buildMarketContext({
        markets: card.allMarkets,
        timezone: city.timezone,
        threshold: city.threshold,
        maxPrice,
        maxSpreadCents: trading.maxSpreadCents,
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
    const opportunity = opportunityState(standard)
    const lastCompleted = [...runs].reverse().find((item) => item.id !== run.id && item.outcome.status === 'completed')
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
      card,
      marketAlerts: alerts,
      nwp,
      metar,
      clock,
      pricing: {
        display: 'Gamma displayYesPriceCents：只用于排序和叙述，不得当作买盘/卖盘证据。',
        bid: 'CLOB bestBidCents：判断买方强度的唯一价格；比较买盘必须 bid 对 bid。',
        ask: 'CLOB bestAskCents：判断可成交价/卖方强度的唯一价格。',
        rule: 'display 与 bid/ask 不能混算；display 下跌不等于买方撤退。',
      },
      entryBand: {
        floorCents: 65,
        thresholdCents: Number((city.threshold * 100).toFixed(2)),
        maxPriceCents: maxPrice === null ? null : Number((maxPrice * 100).toFixed(2)),
      },
      standard,
      opportunity,
      priceChecks,
      market,
      delta: 'error' in market ? null : snapshotDelta(lastCompleted?.id ?? null, previousSnapshot, { clock, market, metar, opportunity }),
      prior: priorCognition(runs),
      at: iso(),
      reason,
    }
    await atomicJson(snapshotFile(run.id), input)
    const d = await analyze(day.eventId, input)
    const finishedAt = iso()
    const conditions = d.marketWatches ?? []
    const marketWatches = resolveWatchPlans(conditions, card.allMarkets, Date.parse(finishedAt))
    run.outcome = {
      status: 'completed',
      finishedAt,
      phase: d.phase,
      judgment: d.judgment,
      gaps: marketWatches.length === conditions.length ? d.gaps : [...d.gaps, 'P1 部分 DSH 监控条件无法匹配两个唯一、开放的 YES 档位'],
      evidence: d.facts.map((fact) => ({
        source: '城市快照',
        reference: run.id,
        availableAt: input.at,
        fact,
      })),
      nextAction: d.nextAction,
      cognition: d.cognition,
      marketWatches,
      attention: lastCompleted && d.phase !== '数据不足' && d.facts.length > 0 ? d.attention ?? undefined : undefined,
      // Pausing the timer still leaves independent events and explicit watches active.
      nextReview: d.stopDailyReview ? null : {
        purpose: d.nextAction,
        dueAt: new Date(Date.parse(finishedAt) + d.minutes * 60000).toISOString(),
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
  if (!process.env.DEEPSEEK_API_KEY) throw new Error('缺少 DEEPSEEK_API_KEY')
  await mkdir(root, { recursive: true })
  const lock = new Database(path.join(root, 'owner.sqlite'))
  lock.exec('BEGIN EXCLUSIVE')
  process.on('SIGTERM', () => {
    stopping = true
  })
  process.on('SIGINT', () => {
    stopping = true
  })
  const audited = new Map<number, number>()
  const watches = new Map<number, { date: string; eventId: string; watch: MarketWatch }>()
  let cursor = 0
  while (!stopping) {
    let error: string | null = null
    try {
      const response = await fetch(new URL('/api/weather-dashboard?scope=entry', origin), {
        signal: AbortSignal.timeout(30000),
      })
      if (!response.ok) throw new Error('天气接口不可用')
      const data = (await response.json()) as { cards: Card[] }
      // Sample even while both model slots are occupied.
      await Promise.all(cities.map(async city => {
        const card = data.cards.find(c => c.city.id === city.id)
        const active = watches.get(city.id)
        const today = cityClock(city.timezone, new Date()).localDate
        if (!card?.eventId || !/^\d+$/.test(card.eventId) || card.date !== today || card.eventClosed) {
          if (card?.eventClosed || (active && active.date !== today)) watches.delete(city.id)
          else active?.watch.resetContinuity()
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
          await review(city, card, watches.get(city.id)?.watch)
        })()
          .catch((e) => console.error('DSH city', city.id, e.message))
          .finally(() => busy.delete(city.id))
      }
    } catch {
      for (const { watch } of Array.from(watches.values())) watch.resetContinuity()
      error = '天气接口不可用'
    }
    await atomicJson(path.join(root, 'heartbeat.json'), { at: iso(), error })
    if (!stopping) await sleep(15000)
  }
  while (busy.size) await sleep(200)
  lock.close()
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
