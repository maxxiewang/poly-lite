import type { MadisReading } from './madis'
import { readPair, readFrame, type Frame, type Pair } from './market'
import { MAX_BOOK_AGE_MS } from './logic'

const HOUR = 3600000
const MAX_INTERVAL = 7500
export function continuous(a: Frame, b: Frame) {
  return b.at > a.at && b.at - a.at <= MAX_INTERVAL &&
    (['holder', 'higher'] as const).every(side => {
      const prev = a[side], next = b[side]
      return prev && next && next.at >= prev.at && next.at - prev.at <= MAX_INTERVAL
    })
}

function extrema(rows: Frame[], side: 'holder' | 'higher') {
  let low: number[] | null = null, high: number[] | null = null
  for (const row of rows) {
    const q = row[side]
    if (q?.ask == null) continue
    if (!low || low[0] > q.ask) low = [q.ask, q.at]
    if (!high || high[0] < q.ask) high = [q.ask, q.at]
  }
  return { low, high }
}

function slices(rows: Frame[], now: number, from: number, to: number, step: number) {
  const bins = Array.from({ length: (from - to) / step }, (): Frame[] => [])
  for (const row of rows) {
    const age = now - row.at
    if (age >= to && age < from) bins[bins.length - 1 - Math.floor((age - to) / step)].push(row)
  }
  return { fromSecondsAgo: from / 1000, toSecondsAgo: to / 1000, intervalSeconds: step / 1000,
    samples: bins.map(bin => {
      const last = bin.at(-1)
      if (!last) return null
      const range = (key: 'holder' | 'higher') => {
        const { low, high } = extrema(bin, key)
        const q = bin.flatMap(f => f[key] ? [f[key]!] : [])
        const bids = q.flatMap(x => x.bid == null ? [] : [x.bid])
        return [last[key]?.ask ?? null, last[key]?.bid ?? null, low?.[0] ?? null, high?.[0] ?? null,
          bids.length ? Math.min(...bids) : null, bids.length ? Math.max(...bids) : null]
      }
      return [range('holder'), range('higher'), last.askGap, bin.length, bin.filter(f => f.askGap == null).length]
    }) }
}

export function history60m(frames: Frame[], now: number) {
  const rows = frames.filter(f => f.at > now - HOUR && f.at <= now)
  const segments: { leader: string; from: number; to: number }[] = []
  let previous: Frame | undefined, gaps = 0, lastSwitchAt: number | null = null
  let lastLeader: string | undefined
  for (const f of rows) {
    const broken = previous && !continuous(previous, f)
    const leader = f.askGap == null ? 'unknown' : f.askGap === 0 ? 'tie' : f.askGap > 0 ? 'holder' : 'higher'
    const prior = segments.at(-1)
    if (broken || leader === 'unknown') {
      gaps++
      lastLeader = undefined
    }
    if (leader === 'holder' || leader === 'higher') {
      if (lastLeader && leader !== lastLeader) lastSwitchAt = f.at
      lastLeader = leader
    }
    if (!broken && prior?.leader === leader) prior.to = f.at
    else segments.push({ leader, from: f.at, to: f.at })
    previous = f
  }
  const current = segments.at(-1)
  return {
    source: 'CLOB /book 实采，全部价格单位为美分，时间为 Unix 毫秒。只比较两档卖一。缺样无法证明持续领先。',
    firstAt: rows[0]?.at ?? null, samples: rows.length, incompleteOrDiscontinuous: gaps,
    askExtrema: { format: '[卖一, 时间]', holder: extrema(rows, 'holder'), higher: extrema(rows, 'higher') },
    leaderTimeline: segments.slice(-20), lastSwitchAt,
    leadingSeconds: current && current.leader !== 'unknown' && current.leader !== 'tie' ? (current.to - current.from) / 1000 : null,
    format: '每段从旧到新。每格 [持仓,竞争档,末次卖一差,采样数,缺卖一对数]。各档 [末卖一,末买一,最低卖一,最高卖一,最低买一,最高买一]。null 为缺失。',
    windows: [slices(rows, now, HOUR, 900000, 60000), slices(rows, now, 900000, 180000, 30000),
      slices(rows, now, 180000, 0, 5000)],
  }
}

// Independent of the review queue so a slow DSH reply cannot hide a rebound.
export class StopTape {
  frames: Frame[] = []
  private observations = new Map<number,MadisReading>()
  private observationKey?: string

  // Copy the window so sampling during a review cannot change the evidence logged for it.
  madisHistory() {
    return Array.from(this.observations.values()).sort((a,b)=>a.observedAt-b.observedAt)
  }

  private higherToken?: string
  private pending?: Promise<Frame>
  pair?: Pair
  constructor(readonly token: string, private resolve = readPair, private read = readFrame) {}

  sample(): Promise<Frame> {
    if (!this.pending) this.pending = this.capture().finally(() => { this.pending = undefined })
    return this.pending
  }

  private async capture() {
    const pair = await this.resolve(this.token)
    const frame = await this.read(pair)
    // Never splice two competitors' quotes together. Keep the held leg for
    // the five-minute drop check and the holder's own price watches.
    if (pair.higher) {
      if (this.higherToken && this.higherToken !== pair.higher.yesTokenId) {
        this.frames = this.frames.map(({ at, holder }) => ({ at, holder, higher: null, askGap: null }))
      }
      this.higherToken = pair.higher.yesTokenId
    }
    const row = pair.weather.madis
    if (row && pair.date) {
      const key = pair.date + '/' + row.station
      if (this.observationKey !== key) this.observations.clear()
      this.observationKey = key
      this.observations.set(row.observedAt,{...row})
    }
    this.observations.forEach((_,at)=>{
      if (at <= frame.at - HOUR) this.observations.delete(at)
    })
    this.pair = pair
    while (this.frames.length && this.frames[0].at <= frame.at - HOUR) this.frames.shift()
    this.frames.push(frame)
    return frame
  }

  async latest() {
    const last = this.frames.at(-1)
    if (last && Date.now() - last.at <= 2500 &&
        [last.holder, last.higher].every(q => !q || Date.now() - q.at <= MAX_BOOK_AGE_MS)) return last
    return this.sample()
  }
}
