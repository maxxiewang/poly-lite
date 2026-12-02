import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MarketWatch, resolveWatchPlans, sampleMarket } from '../weather-analysts/market-watch'
import { attentionChange, watchCondition, type WatchQuote } from '../weather-analysts/market-signals'
import { weatherConflict } from '../weather-analysts/weather-conflict'
import type { EntryCondition } from '../weather-entry/condition-status'

const epoch = Date.parse('2026-12-01T10:00:00Z')
const leader = { label: '17°C', yesTokenId: '101', acceptingOrders: true }
const second = { label: '18°C', yesTokenId: '102', acceptingOrders: true }
const outsideRank = { label: '19°C', yesTokenId: '103', acceptingOrders: true }
const ranked = [leader, second, outsideRank]
const at = (sec: number) => epoch + sec * 1000
const quote = (market: typeof leader, sec: number, bid: number | null, ask: number | null, bidSize = 200): WatchQuote =>
  ({ token: market.yesTokenId, label: market.label, at: at(sec), bid, ask, bidSize: bid === null ? null : bidSize, askSize: ask === null ? null : 180 })
const defaults = { priceBand: { threshold: 90, cap: 96 }, standard: { available: false }, plans: [] }
function frame(watch: MarketWatch, sec: number, quotes: WatchQuote[], options: Parameters<MarketWatch['sample']>[3] = defaults, markets = ranked) {
  watch.sample(markets, new Map(quotes.map(q => [q.token, q])), at(sec), options)
}

test('单档守价须有连续新鲜样本，缺样、出界或重启后重新计时', () => {
  const condition = watchCondition.parse({ leader: outsideRank.label, side: 'bid',
    minCents: 74, maxCents: 78, holdSeconds: 60, windowMinutes: 10 })
  const plans = resolveWatchPlans([condition], ranked, at(0)).map(plan => ({ ...plan, runId: 'one' }))
  let watch = new MarketWatch()
  const sample = (sec: number, price?: number) => frame(watch, sec,
    price === undefined ? [] : [quote(outsideRank, sec, price, 80)], { ...defaults, plans })
  const alerts = (sec: number) => watch.alerts(at(sec), 'one', true)
  sample(0, 74)
  sample(30, 78)
  sample(45)
  sample(60, 76)
  sample(90, 73)
  sample(100, 76)
  sample(155, 76)
  assert.equal(alerts(155).length, 0)
  watch = new MarketWatch()
  sample(175, 75)
  sample(205, 76)
  assert.equal(alerts(205).length, 0)
  sample(235, 78)
  assert.equal(alerts(235).length, 1)
  assert.deepEqual(alerts(235)[0].quotes.map(q => q.at), [at(175), at(235)])
  watch.acknowledge(alerts(235))
  sample(250, 76)
  assert.equal(alerts(250).length, 0)
})

test('普通挂量变化不触发复看', () => {
  const watch = new MarketWatch()
  for (const [sec, size] of [[0, 200], [30, 30], [60, 150], [90, 20]]) {
    frame(watch, sec, [quote(leader, sec, 49, 51, size)])
  }
  assert.equal(watch.priority(at(150)), 0)
  assert.deepEqual(watch.alerts(at(150), undefined, true), [])

})

test('等待结算忽略流动性下降和卖一越过上限，仍可由竞争或同站实测唤醒', () => {
  const watch = new MarketWatch()
  const report = (kind: Parameters<MarketWatch['report']>[0]['kind'], sec: number) =>
    watch.report({ kind, label: leader.label, detectedAt: at(sec), quotes: [] }, kind, 0)
  report('盘口流动性下降', 0)
  report('卖一越过原价格上限', 0)
  assert.deepEqual(watch.alerts(at(60), undefined, false, true), [])
  report('竞争档持续逼近', 60)
  report('同站实测越过热门档上界', 61)
  assert.deepEqual(watch.alerts(at(61), undefined, true, true).map(alert => alert.kind), [
    '竞争档持续逼近', '同站实测越过热门档上界',
  ])
})

test('same leader reprices on both sides, and rapid drop and sustained narrowing share a batch', () => {
  const watch = new MarketWatch()
  frame(watch, 0, [quote(leader, 0, 73, 75), quote(second, 0, 55, 58)])
  frame(watch, 45, [quote(leader, 45, 64, 66, 48), quote(second, 45, 59, 61)])
  assert.deepEqual(watch.alerts(at(45)), [])
  frame(watch, 75, [quote(leader, 75, 64, 66, 48), quote(second, 75, 60, 62)])
  frame(watch, 90, [quote(leader, 90, 64, 66, 48), quote(second, 90, 60, 62)])
  const batch = watch.alerts(at(90))
  assert.deepEqual(batch.map(alert => alert.kind), ['热门档急跌', '竞争档持续逼近'])
  assert.deepEqual(batch[0].quotes.map(q => [q.at, q.bidSize, q.askSize]), [
    [at(0), 200, 180], [at(45), 48, 180],
  ])
  assert.match(batch[1].detail!, /18¢ → 4¢/)
  watch.acknowledge(batch)
  assert.deepEqual(watch.alerts(at(90), undefined, true), [])
})

test('a steady leader still wakes for a sustained challenger rise, but a leader drop alone does not', () => {
  for (const challengerRises of [true, false]) {
    const watch = new MarketWatch()
    frame(watch, 0, [quote(leader, 0, 75, 78), quote(second, 0, 55, 58)])
    const bid = challengerRises ? 75 : 65
    const challenger = challengerRises ? 65 : 55
    for (const time of [30, 60, 90]) frame(watch, time, [quote(leader, time, bid, bid + 3), quote(second, time, challenger, challenger + 3)])
    assert.equal(watch.alerts(at(90), undefined, true).some(alert => alert.kind === '竞争档持续逼近'), challengerRises)
  }
})

test('stale books, gaps, rank changes and first frames establish new baselines', () => {
  for (const interruption of ['stale', 'gap', 'rank', 'reset']) {
    const watch = new MarketWatch()
    frame(watch, 0, [quote(leader, 0, 75, 77), quote(second, 0, 60, 62)])
    if (interruption === 'stale') frame(watch, 20, [quote(leader, 0, 75, 77)])
    if (interruption === 'reset') watch.resetContinuity()
    const time = interruption === 'gap' ? 60 : 40
    const rank = interruption === 'rank' ? [second, leader] : ranked
    frame(watch, time, [quote(leader, time, 53, 57), quote(second, time, 64, 68)], defaults, rank)
    assert.deepEqual(watch.alerts(at(time), undefined, true), [], interruption)
  }
})

test('confirmed platform break and repair use the prior band as the reference through a gradual drop', () => {
  const watch = new MarketWatch()
  for (let sec = 0; sec <= 300; sec += 30) frame(watch, sec, [quote(leader, sec, 68, 70)])
  frame(watch, 330, [quote(leader, 330, 67, 69)])
  frame(watch, 360, [quote(leader, 360, 66, 68)])
  frame(watch, 390, [quote(leader, 390, 64, 66)])
  assert.deepEqual(watch.alerts(at(390), undefined, true), [])
  frame(watch, 420, [quote(leader, 420, 64, 66)])
  assert.equal(watch.alerts(at(420), undefined, true)[0].kind, '平台报价下破')
  frame(watch, 450, [quote(leader, 450, 68, 70)])
  frame(watch, 480, [quote(leader, 480, 67, 69)])
  assert.equal(watch.alerts(at(480), undefined, true).length, 1)
  for (const sec of [510, 540, 570]) frame(watch, sec, [quote(leader, sec, 68, 70)])
  const repair = watch.alerts(at(570), undefined, true).find(alert => alert.kind === '平台报价修复')
  assert.deepEqual(repair?.quotes.map(q => q.at), [at(0), at(300), at(420), at(510), at(570)])
})

test('price window and original gate state trigger independently, a missing quote does not', () => {
  const watch = new MarketWatch()
  const gates = (fourPass: boolean): EntryCondition[] => Array.from({ length: 5 }, (_, i) => ({
    name: `闸 ${i + 1}`, rule: '原规则', state: i === 4 && fourPass ? 'fail' : 'pass', detail: '原生产结果',
  }))
  for (const [sec, bid, ask] of [[0, 86, 89], [30, 87, 90], [60, 92, 96], [90, null, 96]] as const) {
    frame(watch, sec, [quote(leader, sec, bid, ask)], {
      ...defaults, standard: { available: true, accepting: true, connected: true, candidate: second.label,
        asOf: new Date(at(sec)).toISOString(), conditions: gates(sec === 0) },
    })
  }
  const alerts = watch.alerts(at(90), undefined, true)
  assert.deepEqual(alerts.map(alert => alert.kind), [
    '卖一进入原价格带', '原五闸由四闸通过转为全通过', '卖一越过原价格上限',
  ])
  assert.match(alerts[1].detail!, /闸 5 fail.*→.*闸 5 pass/)
})

test('DSH uses chosen quote side and actual continuity for named tokens outside the top two', () => {
  const spec = { leader: leader.label, challenger: outsideRank.label, side: 'ask' as const,
    maxGapCents: 4, holdSeconds: 30, windowMinutes: 3 }
  assert.equal(watchCondition.safeParse(spec).success, true)
  assert.equal(watchCondition.safeParse({ ...spec, windowMinutes: 1, holdSeconds: 60 }).success, false)
  assert.equal(resolveWatchPlans([spec], [...ranked, outsideRank], at(1)).length, 0)
  const plans = resolveWatchPlans([spec], ranked, at(1)).map(plan => ({ ...plan, runId: 'prior' }))
  const watch = new MarketWatch()
  for (const time of [5, 20, 40, 55, 70]) {
    const books = [quote(leader, time, 61, 64)]
    if (time !== 20) books.push(quote(outsideRank, time, 48, 60))
    frame(watch, time, books, { ...defaults, plans })
    assert.equal(watch.alerts(at(time), 'prior', true).length, time === 70 ? 1 : 0)
  }
  assert.equal(watch.alerts(at(70), 'prior', true)[0]?.planRunId, 'prior')
  assert.deepEqual(watch.alerts(at(70), 'superseding-run', true), [])
  frame(watch, 181, [quote(leader, 181, 61, 64), quote(outsideRank, 181, 48, 60)], { ...defaults, plans })
  assert.deepEqual(watch.alerts(at(181), 'prior', true), [])
})

test('quotes are read for the two ranked tokens and explicit watch tokens, keeping an empty side', async () => {
  const plans = resolveWatchPlans([{
    leader: leader.label, challenger: outsideRank.label, side: 'ask',
    maxGapCents: 4, holdSeconds: 30, windowMinutes: 3,
  }], ranked, at(0))
  const seen: string[] = []
  const books = await sampleMarket(ranked, plans, async token => {
    seen.push(token)
    const recent = token !== second.yesTokenId
    return {
      source: 'fixture', tokenId: token, conditionId: 'fixture', bookTimestampUtc: new Date(epoch).toISOString(),
      fetchedAtUtc: new Date(epoch).toISOString(), ageMs: 0, maxAgeMs: 15_000, freshness: recent ? 'recent' : 'stale',
      priceUnit: 'USD per share', sizeUnit: 'shares', bestBid: null, bestAsk: { price: 0.74, size: 12 },
      bids: [], asks: [{ price: 0.74, size: 12 }], totalBidLevels: 0, totalAskLevels: 1, minOrderSize: 5, tickSize: 0.01,
    }
  })
  assert.deepEqual(seen, ['101', '102', '103'])
  assert.deepEqual(Array.from(books.values()).map(q => [q.token, q.bid, q.ask, q.askSize]), [
    ['101', null, 74, 12], ['103', null, 74, 12],
  ])
})

test('METAR conflict only qualifies matching day, station, rule unit, bounded bucket and raw temperature', () => {
  const source = 'https://www.weather.gov/wrh/timeseries?site=FACT'
  const rules = `This market will resolve to the temperature range that contains the highest temperature recorded by NOAA at the Cape Town International Airport Station in degrees Celsius on 1 Dec '26.\nSee ${source}. It measures temperatures to whole degrees Celsius.`
  const report = { observedAtUtc: new Date(epoch).toISOString(), rawText: 'SPECI FACT 011000Z 30004KT 9999 19/12 Q1013', tempC: 19 }
  const input = { market: { ...leader, label: '16–17°C', description: rules, resolutionSource: source },
    date: '2026-12-01', airport: 'FACT', timezone: 'Africa/Johannesburg', now: at(25), reports: [report] }
  assert.match(weatherConflict(input)?.detail ?? '', /SPECI.*19°C.*17°C/)
  for (const label of ['17°C or higher', '17°F', '16°F–17°C']) assert.equal(weatherConflict({ ...input, market: { ...input.market, label } }), null)
  assert.equal(weatherConflict({ ...input, date: '2026-12-02' }), null)
  assert.equal(weatherConflict({ ...input, reports: [{ ...report, rawText: report.rawText.replace('FACT', 'ZUCK') }] }), null)
  assert.equal(weatherConflict({ ...input, reports: [{ ...report, rawText: report.rawText.replace('011000Z', '301000Z') }] }), null)
  assert.equal(weatherConflict({ ...input, reports: [{ ...report, rawText: report.rawText.replace('19/12', '18/12') }] }), null)
  assert.equal(weatherConflict({ ...input, market: { ...input.market, resolutionSource: source.replace('FACT', 'ZUCK') } }), null)
  const fahrenheit = { ...input, market: { ...input.market, label: '63–64°F', description: rules.replaceAll('Celsius', 'Fahrenheit') } }
  assert.match(weatherConflict(fahrenheit)?.detail ?? '', /66\.2°F.*64°F/)
  assert.equal(attentionChange.safeParse({ before: '原判断', evidence: '新证据' }).success, false)
})
