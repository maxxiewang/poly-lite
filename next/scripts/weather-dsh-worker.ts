import { randomUUID } from 'node:crypto'
import { mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import Database from 'better-sqlite3'
import { setTimeout as sleep } from 'node:timers/promises'
import { cities } from '../weather-entry/cities'
import { cityClock, WeatherBackend } from '../weather-mcp/backend'
import { cityDayRecord, type CityDayRecord } from '../weather-analysts/record'
import { atomicJson, dayFile, jsonFile, readDay, root } from '../weather-analysts/files'
import { analyze } from '../weather-analysts/model'

type City = (typeof cities)[number]
type Run = CityDayRecord['analysts']['dsh'][number]
type Card = {
  city: { id: number }
  date: string
  eventId: string | null
  eventClosed: boolean
  allMarkets: { label: string; yesPrice: number | null }[]
  metarRows: { observedAtUtc: string }[]
  taf: unknown
  dataQuality: unknown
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
async function review(city: City, card: Card) {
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
  const snapshotFile = (id: string) => path.join(root, 'inputs', day.eventId, id + '.json')
  let trigger: Run['trigger'] = 'start'
  let reason = '新市场日'
  if (last && outcome) {
    if (last.trigger === 'settlement' && outcome.status === 'completed') return
    if (outcome.status === 'failed') {
      if (Date.now() - Date.parse(outcome.finishedAt) < 300000) return
      trigger = 'recovery'
      reason = '失败后重试'
    } else if (previous && Date.parse(previous.dueAt) <= Date.now()) {
      trigger = 'timer'
      reason = '预约到时'
    } else {
      const prior = await jsonFile(snapshotFile(last.id))
      if (
        previous?.wakeEarlierIf.includes('METAR') &&
        card.metarRows[0]?.observedAtUtc &&
        card.metarRows[0].observedAtUtc !== prior?.card.metarRows[0]?.observedAtUtc
      ) {
        trigger = 'weather'
        reason = '新机场报文'
      } else if (
        previous?.wakeEarlierIf.includes('LEADER') &&
        card.allMarkets[0]?.label &&
        card.allMarkets[0].label !== prior?.card.allMarkets[0]?.label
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
    previousPlanRunId: previous ? last!.id : null,
    outcome: { status: 'running' },
  }
  runs.push(run)
  await save(day)
  try {
    const nwp = await backend.nwpPeaks(city.id).catch(() => ({ error: '预报数据不可用' }))
    const input = {
      card,
      nwp,
      at: iso(),
      reason,
      history: runs.slice(-25, -1).map((r) => ({ at: r.wokeAt, outcome: r.outcome })),
    }
    await atomicJson(snapshotFile(run.id), input)
    const d = await analyze(day.eventId, input)
    const finishedAt = iso()
    run.outcome = {
      status: 'completed',
      finishedAt,
      phase: d.phase,
      judgment: d.judgment,
      gaps: d.gaps,
      evidence: d.facts.map((fact) => ({
        source: '城市快照',
        reference: run.id,
        availableAt: input.at,
        fact,
      })),
      nextAction: d.nextAction,
      nextReview: {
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
      error: e instanceof Error ? e.name + '：模型或数据处理失败' : '执行失败',
    }
    console.error('DSH review failed', city.id, run.id, e instanceof Error ? e.name : 'error')
  }
  await save(day)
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
  let cursor = 0
  while (!stopping) {
    let error: string | null = null
    try {
      const response = await fetch(new URL('/api/weather-dashboard?scope=entry', origin), {
        signal: AbortSignal.timeout(30000),
      })
      if (!response.ok) throw new Error('天气接口不可用')
      const data = (await response.json()) as { cards: Card[] }
      const ordered = [...cities.slice(cursor), ...cities.slice(0, cursor)]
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
          await review(city, card)
        })()
          .catch((e) => console.error('DSH city', city.id, e.message))
          .finally(() => busy.delete(city.id))
      }
    } catch {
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
