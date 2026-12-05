import type { CityDayRecord } from './record'

type Run = CityDayRecord['analysts']['dsh'][number]

export function runLabel(run: Run) {
  const { outcome } = run
  if (outcome.status === 'running') return '分析中'
  if (outcome.status === 'failed') return '分析失败'
  if (run.trigger === 'settlement') return '已结算'
  if (outcome.entryDecision?.action === 'BUY_YES') return '建议下单'
  if (outcome.entryDecision?.action === 'WAIT') return '建议等待'
  return null
}
