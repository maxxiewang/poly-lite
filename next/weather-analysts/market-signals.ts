import { z } from 'zod'

const label = z.string().trim().min(1).max(120)
const token = z.string().regex(/^[1-9][0-9]{0,77}$/)
const timestamp = z.number().int().positive()
const cents = z.number().min(0).max(100)

const watchBase = {
  leader: label,
  side: z.enum(['bid', 'ask']),
  holdSeconds: z.number().int().min(30).max(900),
  windowMinutes: z.number().int().min(1).max(120),
}

export const watchCondition = z.union([
  z.strictObject({ ...watchBase, challenger: label, maxGapCents: cents }).refine(c => c.leader !== c.challenger),
  z.strictObject({ ...watchBase, minCents: cents, maxCents: cents }).refine(c => c.minCents <= c.maxCents),
]).refine(c => c.holdSeconds < c.windowMinutes * 60)

export const marketWatchPlan = z.strictObject({
  condition: watchCondition,
  leaderToken: token,
  challengerToken: token.optional(),
  startsAt: timestamp,
  expiresAt: timestamp,
}).refine(plan => ('challenger' in plan.condition) === (plan.challengerToken !== undefined))

export const attentionChange = z.strictObject({
  before: z.string().trim().min(1).max(360),
  evidence: z.string().trim().min(1).max(360),
  focus: z.string().trim().min(1).max(360),
})

export const watchQuote = z.strictObject({
  token,
  label,
  at: timestamp,
  bid: cents.nullable(),
  ask: cents.nullable(),
  bidSize: z.number().positive().nullable(),
  askSize: z.number().positive().nullable(),
})

export const marketAlert = z.strictObject({
  kind: z.enum(['热门档急升', '热门档急跌', '竞争档持续逼近', '平台报价下破', '平台报价修复',
    '卖一进入原价格带', '卖一越过原价格上限', '原五闸由四闸通过转为全通过',
    '同站实测越过热门档上界', '盘口流动性下降', 'DSH 监控条件满足']),
  label: z.string().min(1),
  detectedAt: timestamp,
  quotes: z.array(watchQuote),
  detail: z.string().optional(),
  planRunId: z.string().optional(),
})

export type WatchCondition = z.infer<typeof watchCondition>
export type MarketWatchPlan = z.infer<typeof marketWatchPlan>
export type WatchQuote = z.infer<typeof watchQuote>
export type MarketAlert = z.infer<typeof marketAlert>
