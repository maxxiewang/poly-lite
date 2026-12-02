import type { CityDayRecord } from './record'

type Run = CityDayRecord['analysts']['dsh'][number]

export function runLabel(run: Run, current: boolean, now = Date.now()) {
  if (run.outcome.status === 'completed') {
    const { phase, entryDecision, nextReview } = run.outcome
    if (run.trigger === 'settlement') return '已结算'
    if (entryDecision?.action === 'BUY_YES') {
      if (!current) return '曾建议下单'
      if (Date.parse(entryDecision.expiresAt) > now) return '建议下单'
      return '方向形成中'
    }
    if (phase === '机会已结束' || (phase === '等待结算' && !nextReview)) return '机会已结束'
    if (['方向形成中', '方向收敛', '尾盘成熟', '平台形成'].includes(phase)) return '方向形成中'
    return '方向未明'
  }
  return run.outcome.status === 'failed' ? '失败' : '执行中'
}
