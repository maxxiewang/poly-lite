import type { CityDayRecord } from './record'

type Run = CityDayRecord['analysts']['dsh'][number]

export function runLabel(run: Run) {
  if (run.outcome.status === 'completed') {
    const { phase, entryDecision, nextReview } = run.outcome
    if (run.trigger === 'settlement') return '已结算'
    if (entryDecision?.action === 'BUY_YES') return '建议下单'
    if (phase === '机会已结束' || (phase === '等待结算' && !nextReview)) return '机会已结束'
    if (['方向形成中', '方向收敛', '尾盘成熟', '平台形成'].includes(phase)) return '方向形成中'
    return '方向未明'
  }
  return run.outcome.status === 'failed' ? '失败' : '执行中'
}

/** A timeline row describes the decision as published, independent of later runs or expiry. */
export function timelineLabel(run: Run) {
  if (run.trigger !== 'settlement' && run.outcome.status === 'completed') {
    const decision = run.outcome.entryDecision
    if (decision?.action === 'WAIT') return '建议等待'
  }
  return runLabel(run)
}
