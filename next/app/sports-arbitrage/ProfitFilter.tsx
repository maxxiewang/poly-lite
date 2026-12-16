import { useRef } from 'react'
import { thresholds, type Filter, type Metric } from '@/sports-arbitrage/filters'

const control = 'min-h-11 rounded-lg border border-border bg-surface px-3 text-sm'
export default function ProfitFilter({
  filter: f,
  change,
  counts,
}: {
  filter: Filter
  change: (f: Filter) => void
  counts?: number[]
}) {
  const minimum = useRef<HTMLInputElement>(null)
  const label = (v: number) =>
    v === 0 ? '全部正值' : f.metric === 'usd' ? '+$' + v : '+' + v + (f.metric === 'roi' ? '%' : '¢')
  return (
    <div className="space-y-3 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="筛选单位"
          className={control}
          value={f.metric}
          onChange={(e) => change({ ...f, metric: e.target.value as Metric })}
        >
          <option value="usd">预计利润 ($)</option>
          <option value="roi">收益率 (%)</option>
          <option value="cents">每组利润 (¢)</option>
        </select>
        <label>
          至少{' '}
          <input
            type="number"
            min="0"
            step="any"
            aria-label="最低利润门槛"
            className={control + ' w-24'}
            ref={minimum}
            defaultValue={f.min || ''}
            placeholder="0"
            onChange={(e) => change({ ...f, min: Math.max(0, Number(e.target.value)) })}
          />
        </label>
        <label>
          双腿总成本 ≤ ${' '}
          <input
            type="number"
            min="0"
            step="any"
            aria-label="双腿总成本上限"
            defaultValue={f.budget || ''}
            placeholder="不限"
            className={control + ' w-24'}
            onChange={(e) => change({ ...f, budget: Math.max(0, Number(e.target.value)) })}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium" aria-live="polite">
          {f.min === 0
            ? '全部正收益'
            : (f.metric === 'roi' ? '收益率' : f.metric === 'usd' ? '预计利润' : '每组利润') +
              ' ≥ ' +
              label(f.min)}
        </span>
        {thresholds.map((n, i) => (
          <button
            key={n}
            aria-label={label(n)}
            aria-pressed={f.min === n}
            className={
              control + (f.min === n ? ' border-teal-600 font-semibold text-teal-700 dark:text-teal-400' : '')
            }
            onClick={() => {
              if (minimum.current) minimum.current.value = n ? String(n) : ''
              change({ ...f, min: n })
            }}
          >
            {label(n)} <span className="ml-1 tabular-nums"> {counts?.[i] ?? '—'}</span>
          </button>
        ))}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        收益率 +4% 表示按该报价每投入 $100 预计赚
        $4。不同份额的成交均价可能不同。各档统计达到或超过门槛的数量，不能相加。总成本仅筛选已有份额。
      </p>
    </div>
  )
}
