import { continuous } from './history'
import { centsDiff, type Frame } from './market'
import { ALERT_RULES } from './logic'

const MINUTE = 60_000

// Neither repeated quotes nor a delayed sampling loop can advance the clock on their own.
function elapsed(first: Frame, last: Frame) {
  return Math.min(last.at - first.at, last.holder!.at - first.holder!.at, last.higher!.at - first.higher!.at)
}

export function sustainedLead(frames: Frame[]) {
  const last = frames.at(-1)
  if (!last || last.askGap == null || last.askGap > -ALERT_RULES.leadCents) return null
  let first = last
  for (let i = frames.length - 2; i >= 0; i--) {
    const f = frames[i]
    if (f.askGap == null || f.askGap > -ALERT_RULES.leadCents || !continuous(f, first)) break
    first = f
  }
  const ms = elapsed(first, last)
  return { since: first.at, seconds: ms / 1000, qualified: ms > ALERT_RULES.leadMinutes * MINUTE }
}

function median(values: number[]) {
  values.sort((a,b) => a-b)
  const mid = Math.floor(values.length / 2)
  return (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2
}

// Only use the uninterrupted run of positive challenger leads. Closing a deficit
// before overtaking the holder does not count towards growth or acceleration.
export function leadTrend(frames: Frame[], end = frames.length - 1) {
  const current = frames[end]
  const leadCents = current?.askGap == null ? null : -current.askGap
  const bidLeadCents = current?.holder?.bid != null && current.higher?.bid != null
    ? centsDiff(current.higher.bid, current.holder.bid) : null
  const bins: number[][] = [[], [], [], []]
  let coverage = 0
  let leadChange30s: number | null = null
  let leadChange60s: number | null = null
  let leadChange120s: number | null = null
  for (let i = end; i >= 0; i--) {
    const f = frames[i]
    if (f.askGap == null || f.askGap >= 0 || (i < end && !continuous(f, frames[i+1]))) break
    coverage = elapsed(f, current)
    if (coverage >= MINUTE / 2 && leadChange30s == null) leadChange30s = centsDiff(f.askGap, current.askGap!)
    if (coverage >= MINUTE && leadChange60s == null) leadChange60s = centsDiff(f.askGap, current.askGap!)
    if (coverage >= 2 * MINUTE && leadChange120s == null) leadChange120s = centsDiff(f.askGap, current.askGap!)
    if (coverage >= 4 * MINUTE) break
    const age = current.at - f.at
    if (age < 4 * MINUTE) bins[3 - Math.floor(age / MINUTE)].push(-f.askGap)
  }
  // Four completed trailing minutes give three speeds and two accelerations.
  const minuteMedians = coverage >= 4 * MINUTE ? bins.map(median) : []
  // An even count of quotes can introduce a half hundredth of a cent.
  const deltas = (values: number[]) => values.slice(1).map((v,i) => Number((v-values[i]).toFixed(3)))
  const speeds = deltas(minuteMedians)
  const accelerations = deltas(speeds)
  const expanding = speeds.length === 3 && speeds.every(v => v > 0)
  const accelerating = accelerations.length === 2 && accelerations.every(v => v > 0)
  const exitEligible = leadCents != null && leadCents > 0 && expanding && accelerating &&
    leadCents >= minuteMedians[3]
  return { leadCents, bidLeadCents, leadChange30s, leadChange60s, leadChange120s, minuteMedians, speeds, accelerations,
    expanding, accelerating, exitEligible }
}

// Descriptive context only. Weight by elapsed sample time, excluding missing
// intervals rather than pretending the same side kept leading through them.
export function leadContext(frames: Frame[]) {
  const last = frames.at(-1)
  const since = last ? last.at - MINUTE : 0
  let leaderMs = 0, coveredMs = 0
  let maxLead5m: number | null = null
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i]
    if (f.at < since - 4 * MINUTE) break
    if (f.askGap == null) continue
    maxLead5m = Math.max(0, maxLead5m ?? 0, -f.askGap)
    const next = frames[i+1]
    if (next?.askGap == null || next.at <= since || !continuous(f, next)) continue
    const ms = next.at - Math.max(since, f.at)
    coveredMs += ms
    if (f.askGap < 0) leaderMs += ms
  }
  return { maxLead5m, leadRecovery: maxLead5m != null && last?.askGap != null
    ? centsDiff(maxLead5m, Math.max(0, -last.askGap)) : null,
    leadRatio60s: coveredMs === MINUTE ? leaderMs / MINUTE : null }
}
