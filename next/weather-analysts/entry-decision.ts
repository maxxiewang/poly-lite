import { z } from 'zod'
import { DSH_HISTORY_RULE, dshHistoryGateFresh, type DshHistoryGate } from './history-gate'

const reason = z.string().trim().min(1).max(420)
const wait = z.object({ action: z.literal('WAIT'), reason })
const buy = z.object({
  action: z.literal('BUY_YES'),
  label: z.string().trim().min(1),
  reason,
  invalidation: reason,
  validForMinutes: z.number().int().min(1).max(15),
})
export const entryDecision = z.discriminatedUnion('action', [wait, buy])
export const publishedEntry = z.discriminatedUnion('action', [
  wait,
  buy.extend({ token: z.string().regex(/^\d+$/), expiresAt: z.iso.datetime() }),
])

export function publishEntry(decision: z.infer<typeof entryDecision>, markets: readonly {
  label: string; yesTokenId?: string | null; acceptingOrders?: boolean | null
}[], evidenceAt: string, now: number, historyGate: DshHistoryGate | undefined): z.infer<typeof publishedEntry> {
  if (decision.action === 'WAIT') return decision
  const matches = markets.filter(m => m.label === decision.label)
  const token = matches[0]?.yesTokenId
  const observed = Date.parse(evidenceAt)
  const expires = observed + decision.validForMinutes * 60_000
  if (matches.length !== 1 || matches[0].acceptingOrders !== true || !token || !/^\d+$/.test(token)
      || !Number.isFinite(expires) || observed > now || expires <= now)
    return { action: 'WAIT', reason: '候选档未能唯一匹配开放市场或依据已过期' }
  if (historyGate?.state !== 'pass') return { action: 'WAIT', reason: `${DSH_HISTORY_RULE}，${historyGate?.detail ?? '缺少历史复核证据'}`.slice(0, 420) }
  if (!dshHistoryGateFresh(historyGate, now)) return { action: 'WAIT', reason: `${DSH_HISTORY_RULE}，本轮历史证据已过期` }
  return { ...decision, token, expiresAt: new Date(expires).toISOString() }
}
