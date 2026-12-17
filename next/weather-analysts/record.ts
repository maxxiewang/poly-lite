import { z } from 'zod'
import { publishedEntry } from './entry-decision'
import { weatherCities } from '../app/weather/cities'
import { attentionChange, marketAlert, marketWatchPlan } from './market-signals'

export const DSH_INPUT_VERSION = 3

const text = z.string().trim().min(1)
const utc = z.iso.datetime()
const evidence = z.strictObject({
  source: text,
  reference: text,
  availableAt: utc,
  fact: text,
})
export const cognitionSchema = z.strictObject({
  phase: text,
  summary: text,
  platform: z.strictObject({
    label: text.nullable(),
    formedAtLocal: text.nullable(),
    durationMinutes: z.number().int().nonnegative().nullable(),
    lowestCents: z.number().nullable(),
    drawdownCents: z.number().nullable(),
    recovered: z.boolean().nullable(),
    challenged: z.boolean().nullable(),
    stage: z.enum(['forming', 'challenged', 'repairing', 'stable', 'broken', 'unknown']).optional(),
    note: text.optional(),
  }),
  competition: z.strictObject({
    leader: text.nullable(),
    leaderSinceLocal: text.nullable(),
    strengthening: z.array(text),
    weakening: z.array(text),
  }),
  weather: z.strictObject({
    highestObservedC: z.number().nullable(),
    highestObservedAtLocal: text.nullable(),
    supportive: z.enum(['yes', 'no', 'unclear']),
    note: text,
  }),
  opportunity: z.strictObject({
    state: z.enum(['open', 'closed', 'unknown']),
    reason: text,
  }),
  beliefs: z.array(z.strictObject({
    statement: text,
    status: z.enum(['active', 'verified', 'overturned', 'superseded']),
    evidence: text,
  })),
  openQuestions: z.array(text),
  nextChecks: z.array(text),
  hypotheses: z.array(z.strictObject({ statement: text, basis: text })),
})
const nextReview = z.strictObject({
  dueAt: utc,
  purpose: text,
  wakeEarlierIf: z.array(text),
  booking: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('requested') }),
    z.strictObject({ status: z.literal('confirmed'), receipt: text }),
    z.strictObject({ status: z.literal('failed'), error: text }),
  ]),
})
const outcome = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('running') }),
  z.strictObject({ status: z.literal('failed'), finishedAt: utc, error: text }),
  z.strictObject({
    status: z.literal('completed'), finishedAt: utc, inputVersion: z.literal([2, DSH_INPUT_VERSION]).optional(),
    phase: text, judgment: text, evidence: z.array(evidence),
    gaps: z.array(text), nextAction: text, nextReview: nextReview.nullable(),
    cognition: cognitionSchema.optional(),
    entryDecision: publishedEntry.optional(),
    wakeOn: z.array(z.enum(['METAR', 'LEADER'])).optional(),
    marketWatches: z.array(marketWatchPlan).max(3).optional(),
    attention: attentionChange.optional(),
  }),
])

const run = z.strictObject({
  id: text,
  wokeAt: utc,
  trigger: z.enum(['start', 'timer', 'market', 'weather', 'recovery', 'settlement']),
  reason: text,
  // ID of the successful run which made the appointment consumed by this wake.
  previousPlanRunId: text.nullable(),
  marketAlerts: z.array(marketAlert).optional(),
  outcome,
})
type Run = z.infer<typeof run>

// Each analyst owns a serial, append-ordered journal. A running entry can
// transition to a terminal outcome without changing its wake identity.
const journal = z.array(run).superRefine((runs, ctx) => {
  const ids = new Set<string>()
  let pending: { id: string; dueAt: string; confirmed: boolean } | null = null
  let lastFinish = -Infinity
  let settled = false
  for (let i = 0; i < runs.length; i++) {
    const item = runs[i]
    const issue = (message: string) => ctx.addIssue({ code: 'custom', path: [i], message })
    const wake = Date.parse(item.wokeAt)
    if (ids.has(item.id)) issue('Duplicate run ID')
    ids.add(item.id)
    if (settled || wake < lastFinish) issue('Run follows settlement or overlaps another run')
    if ((i === 0) !== (item.trigger === 'start')) issue('Only the first wake starts the analyst')
    if (item.previousPlanRunId !== (pending?.id ?? null)) issue('Wake must reference the currently pending plan')
    if (item.trigger === 'timer' && (!pending?.confirmed || wake < Date.parse(pending.dueAt))) issue('Timer has no due appointment')
    pending = null
    const result = item.outcome
    if (result.status === 'running') {
      if (i !== runs.length - 1) issue('Only the latest run can still be running')
      continue
    }
    lastFinish = Date.parse(result.finishedAt)
    if (lastFinish < wake) issue('Finish precedes wake')
    if (result.status === 'failed') continue
    if (!result.evidence.length && !result.gaps.length) issue('Record evidence or identify the data gap')
    if (result.evidence.some(e => Date.parse(e.availableAt) > lastFinish)) issue('Unavailable evidence')
    settled = item.trigger === 'settlement'
    if (result.nextReview) {
      if (settled || Date.parse(result.nextReview.dueAt) <= lastFinish) issue('Invalid next appointment')
      pending = { id: item.id, dueAt: result.nextReview.dueAt, confirmed: result.nextReview.booking.status === 'confirmed' }
    }
  }
})

export const cityDayRecord = z.strictObject({
  version: z.literal(1),
  cityId: z.number().int().positive(),
  marketDate: z.iso.date(),
  timezone: text,
  eventId: text,
  analysts: z.strictObject({ dsh: journal, mastra: journal }),
}).superRefine((record, ctx) => {
  const city = weatherCities.find(c => c.id === record.cityId)
  if (city?.timezone !== record.timezone) {
    ctx.addIssue({ code: 'custom', path: ['timezone'], message: 'City and IANA timezone must match the city registry' })
  }
})

export type CityDayRecord = z.infer<typeof cityDayRecord>

// Derive the current view from the journal so history and status agree.
export function analystStatus(runs: readonly Run[]) {
  const last = runs.at(-1)
  if (!last) return 'not_started'
  if (last.outcome.status !== 'completed') return last.outcome.status
  if (last.trigger === 'settlement') return 'settled'
  const booking = last.outcome.nextReview?.booking
  if (!booking) return 'waiting_for_event'
  if (booking.status === 'requested') return 'booking_pending'
  return booking.status === 'confirmed' ? 'scheduled' : 'booking_failed'
}
