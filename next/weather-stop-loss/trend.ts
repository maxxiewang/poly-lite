import { continuous } from './history'
import { centsDiff, type Frame } from './market'
import { ALERT_RULES, EXIT_RULES } from './logic'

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

// A missing pair leaves its slot empty. An observed reversal anywhere in the
// window (even within a populated slot) invalidates the run. Never forward-fill.
function leadWindow(frames: Frame[], end: number, seconds: number, minLead = 0, maxAsk?: number) {
  const last = frames[end]
  const slotMs = EXIT_RULES.slotSeconds * 1000
  const slots = seconds / EXIT_RULES.slotSeconds
  const perMinute = Math.min(slots, MINUTE / slotMs)
  const bins = Array.from({length: slots / perMinute}, ():number[] => [])
  const maxGap = EXIT_RULES.maxGapSeconds * 1000
  let newer: Frame | undefined
  let lastSlot = -1
  let status = 'warming_up'
  for (let i = end; i >= 0; i--) {
    const f = frames[i]
    const age = last.at - f.at
    const bid = f.holder?.bid, rivalBid = f.higher?.bid
    const gap = f.askGap
    if ((gap != null && (gap >= 0 || -gap < minLead)) ||
        (maxAsk != null && f.holder?.ask != null && f.holder.ask > maxAsk) ||
        (minLead > 0 && bid != null && rivalBid != null && rivalBid <= bid)) {
      status = 'threshold_lost'
      break
    }
    if (gap == null || !f.holder || !f.higher || (minLead > 0 && (bid == null || rivalBid == null))) {
      if (i === end) { status = 'missing_pair'; break }
      continue
    }
    if (newer) {
      const dt = [newer.at-f.at, newer.holder!.at-f.holder.at, newer.higher!.at-f.higher.at]
      if (Math.min(...dt) < 0 || Math.max(...dt) > maxGap) { status = 'clock_gap'; break }
      if (Math.min(...dt) === 0) continue
    }
    if (elapsed(f,last) >= seconds * 1000) {
      status = bins.every(b => b.length * 100 >= perMinute * EXIT_RULES.minCoveragePercent)
        ? 'qualified' : 'low_coverage'
      break
    }
    const slot = Math.floor(age / slotMs)
    if (slot < slots && slot !== lastSlot) {
      bins[bins.length - 1 - Math.floor(slot / perMinute)].push(-gap)
      lastSlot = slot
    }
    newer = f
  }
  const coverage = bins.map(b => Math.round(b.length * 100 / perMinute))
  return { status, coverage, medians: status === 'qualified' ? bins.map(median) : [] }
}

// The alert high-water mark resets after a review. Confirmation independently
// needs a real five-minute high predating the entire deterioration window.
function rapidWindow(frames: Frame[], end: number) {
  const now = frames[end]?.holder?.at
  if (now == null) return null
  const cutoff = now - ALERT_RULES.dropMinutes * MINUTE
  let peak = 0
  for (let i = end; i >= 0 && frames[i].at >= cutoff; i--) {
    const q = frames[i].holder
    if (q?.ask != null && q.at >= cutoff && q.at <= now - EXIT_RULES.rapidSeconds * 1000)
      peak = Math.max(peak, q.ask)
  }
  if (!peak) return null
  return { peak, ...leadWindow(frames, end, EXIT_RULES.rapidSeconds, EXIT_RULES.rapidLeadCents,
    centsDiff(peak, ALERT_RULES.dropCents)) }
}

export function leadTrend(frames: Frame[], end = frames.length - 1) {
  const current = frames[end]
  const leadCents = current?.askGap == null ? null : -current.askGap
  const bidLeadCents = current?.holder?.bid != null && current.higher?.bid != null
    ? centsDiff(current.higher.bid, current.holder.bid) : null
  // Keep the short-term change metrics strict for existing watch subscriptions.
  let leadChange30s: number | null = null
  let leadChange60s: number | null = null
  let leadChange120s: number | null = null
  for (let i = end; i >= 0; i--) {
    const f = frames[i]
    if (f.askGap == null || f.askGap >= 0 || (i < end && !continuous(f, frames[i+1]))) break
    const coverage = elapsed(f, current)
    if (coverage >= MINUTE / 2 && leadChange30s == null) leadChange30s = centsDiff(f.askGap, current.askGap!)
    if (coverage >= MINUTE && leadChange60s == null) leadChange60s = centsDiff(f.askGap, current.askGap!)
    if (coverage >= 2 * MINUTE && leadChange120s == null) leadChange120s = centsDiff(f.askGap, current.askGap!)
    if (coverage >= 2 * MINUTE) break
  }
  // Four completed trailing minutes give three speeds and two accelerations.
  const growth = leadWindow(frames, end, 240)
  const minuteMedians = growth.medians
  // An even count of quotes can introduce a half hundredth of a cent.
  const deltas = (values: number[]) => values.slice(1).map((v,i) => Number((v-values[i]).toFixed(3)))
  const speeds = deltas(minuteMedians)
  const accelerations = deltas(speeds)
  const expanding = speeds.length === 3 && speeds.every(v => v > 0)
  const accelerating = accelerations.length === 2 && accelerations.every(v => v > 0)
  const large = leadWindow(frames, end, EXIT_RULES.largeSeconds, EXIT_RULES.largeLeadCents)
  const rapid = rapidWindow(frames, end)
  // Keep overlapping confirmations: a stronger signal must not invalidate
  // an in-flight decision while its original evidence is still valid.
  const routes: ('LARGE_LEAD' | 'CONFIRMED_DROP' | 'EXPANDING')[] = []
  if (large.status === 'qualified') routes.push('LARGE_LEAD')
  if (rapid?.status === 'qualified') routes.push('CONFIRMED_DROP')
  if (expanding && leadCents != null && leadCents >= minuteMedians[3]) routes.push('EXPANDING')
  const route = routes.at(0) ?? null
  const exitEligible = route !== null
  return { leadCents, bidLeadCents, leadChange30s, leadChange60s, leadChange120s, minuteMedians, speeds, accelerations,
    expanding, accelerating, growth, large, rapid, routes, route, exitEligible }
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
