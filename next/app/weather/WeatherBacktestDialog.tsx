'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

import type { WeatherCity } from './cities'
import type { BacktestGridPoint, WeatherBacktestStudy } from './backtest-studies'
import { ConsoleMessage, DetailRow, ReportDrawer, StatusPill, TableHeader } from './weather-ui'

type BacktestResponse = { success: boolean; study?: WeatherBacktestStudy; error?: string }
type Metric = 'pnl' | 'signals' | 'hitRate' | 'displayPrice'

const METRICS: Array<{ id: Metric; label: string; short: string }> = [
  { id: 'pnl', label: '累计 1 USD 代理收益', short: '收益' },
  { id: 'signals', label: '信号数', short: '信号' },
  { id: 'hitRate', label: '命中率', short: '命中率' },
  { id: 'displayPrice', label: '平均显示价', short: '显示价' },
]

/** 热力图格子与间距（px），移动端靠横向滚动保持分辨率。 */
const CELL_PITCH = 12
const CELL_SIZE = 10
const THRESHOLD_LABEL_WIDTH = 30

function valueFor(point: BacktestGridPoint, metric: Metric) {
  if (metric === 'pnl') return point.total_stake_proxy_pnl_usd
  if (metric === 'signals') return point.signals
  if (metric === 'hitRate') return point.hit_rate
  return point.mean_display_price_cents
}

function formatPnl(value: number | null) {
  if (value == null) return '—'
  return `${value >= 0 ? '+' : '−'}$${Math.abs(value).toFixed(2)}`
}

function heatColor(value: number | null, metric: Metric, all: BacktestGridPoint[]) {
  if (value == null) return 'rgb(226 232 240)'
  const values = all.map((point) => valueFor(point, metric)).filter((item): item is number => item != null)
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  if (metric === 'pnl') {
    if (value < 0) {
      const ratio = Math.min(1, Math.abs(value / Math.min(minimum, -0.001)))
      return `hsl(2 66% ${92 - ratio * 36}%)`
    }
    const ratio = Math.min(1, value / Math.max(maximum, 0.001))
    return `hsl(173 56% ${92 - ratio * 45}%)`
  }
  const ratio = (value - minimum) / Math.max(maximum - minimum, 0.001)
  return metric === 'displayPrice'
    ? `hsl(38 82% ${94 - ratio * 38}%)`
    : `hsl(173 52% ${94 - ratio * 42}%)`
}

function metricValue(point: BacktestGridPoint, metric: Metric) {
  const value = valueFor(point, metric)
  if (value == null) return '—'
  if (metric === 'pnl') return formatPnl(value)
  if (metric === 'hitRate') return `${(value * 100).toFixed(1)}%`
  if (metric === 'displayPrice') return `${value.toFixed(1)}¢`
  return `${value}`
}

export function WeatherBacktestDialog({ city, onClose }: { city: WeatherCity; onClose: () => void }) {
  const [study, setStudy] = useState<WeatherBacktestStudy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [metric, setMetric] = useState<Metric>('pnl')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(`/api/weather-backtests/${city.id}`, { cache: 'no-store', signal: controller.signal })
        const payload = await response.json() as BacktestResponse
        if (!response.ok || !payload.success || !payload.study) throw new Error(payload.error || '回测数据加载失败')
        setStudy(payload.study)
        setSelectedKey(`${payload.study.selected_by_full_sample_stake_proxy_pnl.checkpoint_local}/${payload.study.selected_by_full_sample_stake_proxy_pnl.threshold_cents}`)
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '回测数据加载失败')
      }
    })()
    return () => controller.abort()
  }, [city.id])

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  const selected = useMemo(() => study?.grid.find((point) => `${point.checkpoint_local}/${point.threshold_cents}` === selectedKey) ?? study?.selected_by_full_sample_stake_proxy_pnl ?? null, [selectedKey, study])

  return (
    <ReportDrawer
      ariaLabel={`${city.nameCn} 历史回测`}
      title={`${city.nameCn} · ${city.airportCode}`}
      subtitle="历史回测"
      meta={`全量已结算市场日的描述性统计 · 决策时间 ${city.timezone} · ${study ? `${study.analysis_population.market_dates} 个已结算市场日` : '读取中'}`}
      onClose={onClose}
    >
      {error ? <ConsoleMessage tone="warn" text={<><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</>} /> : null}
      {!study && !error ? <ConsoleMessage text="正在读取回测 JSON…" /> : null}
      {study && selected ? <BacktestMap study={study} metric={metric} onMetricChange={setMetric} selected={selected} onSelect={setSelectedKey} /> : null}
    </ReportDrawer>
  )
}

function BacktestMap({ study, metric, onMetricChange, selected, onSelect }: { study: WeatherBacktestStudy; metric: Metric; onMetricChange: (metric: Metric) => void; selected: BacktestGridPoint; onSelect: (key: string) => void }) {
  const times = useMemo(() => Array.from(new Set(study.grid.map((point) => point.checkpoint_local))), [study])
  const thresholds = useMemo(() => Array.from(new Set(study.grid.map((point) => point.threshold_cents))).sort((left, right) => right - left), [study])
  const points = useMemo(() => new Map(study.grid.map((point) => [`${point.checkpoint_local}/${point.threshold_cents}`, point])), [study])
  const selectedMetric = METRICS.find((item) => item.id === metric)!
  const selectedPnl = selected.total_stake_proxy_pnl_usd
  const best = study.selected_by_full_sample_stake_proxy_pnl
  const isFullSampleBest = selected.checkpoint_local === best.checkpoint_local && selected.threshold_cents === best.threshold_cents

  return (
    <div className="flex flex-col">
      <div className="border-b border-border px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="font-mono text-base font-semibold tabular-nums text-foreground">{selected.checkpoint_local} / ≥{selected.threshold_cents}¢</span>
            <StatusPill tone={isFullSampleBest ? 'ok' : 'neutral'}>{isFullSampleBest ? '全样本累计最高' : '查看中的规则'}</StatusPill>
            <span className={`font-mono text-base font-semibold tabular-nums ${selectedPnl != null && selectedPnl >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-700 dark:text-rose-400'}`}>{formatPnl(selectedPnl)}</span>
            <span className="text-[13px] text-subtle-foreground">累计固定 1 USD 价格序列代理收益</span>
          </div>
          <div className="flex items-center rounded-sm border border-border" role="group" aria-label="热力图指标">
            {METRICS.map((item) => <button key={item.id} type="button" onClick={() => onMetricChange(item.id)} aria-pressed={metric === item.id} title={item.label} className={`border-r border-border px-2 py-0.5 text-[13px] font-medium last:border-r-0 ${metric === item.id ? 'bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950' : 'text-muted-foreground hover:bg-surface-muted hover:text-foreground'}`}>{item.short}</button>)}
          </div>
        </div>
        <dl className="mt-1.5 flex flex-wrap gap-x-5 gap-y-0.5">
          <DetailRow label="信号" value={`${selected.signals} 笔`} />
          <DetailRow label="命中 / 信号" value={`${selected.wins} / ${selected.signals} 笔`} />
          <DetailRow label="命中率" value={selected.hit_rate == null ? '—' : `${(selected.hit_rate * 100).toFixed(1)}%`} />
          <DetailRow label="平均显示价" value={selected.mean_display_price_cents == null ? '—' : `${selected.mean_display_price_cents.toFixed(1)}¢`} />
          <DetailRow label="即时 / 后续触发" value={`${selected.checkpoint_entries} / ${selected.later_entries}`} />
          <DetailRow label="有效市场日" value={`${selected.checkpoint_days} / ${study.analysis_population.market_dates}`} />
        </dl>
      </div>

      <section className="border-b border-border px-3 py-2 sm:px-4">
        <TableHeader className="grid-cols-[minmax(0,1fr)_auto] border-b-0 bg-transparent px-0 py-0">
          <span>时间 × 阈值热力图</span>
          <span className="text-right">{selectedMetric.label} · 红低绿高</span>
        </TableHeader>
        <div className="mt-1.5 overflow-x-auto overscroll-x-contain pb-1">
          <div className="min-w-max">
            <div className="flex gap-1.5">
              <div className="shrink-0" style={{ width: THRESHOLD_LABEL_WIDTH }}>
                {thresholds.map((threshold) => <div key={threshold} className="flex items-center justify-end pr-1 font-mono text-[11px] tabular-nums text-subtle-foreground" style={{ height: CELL_SIZE, marginBottom: 2 }}>{threshold}</div>)}
              </div>
              <div className="shrink-0" style={{ width: times.length * CELL_PITCH }}>
                {thresholds.map((threshold) => (
                  <div key={threshold} className="flex" style={{ height: CELL_SIZE, marginBottom: 2, gap: 2 }}>
                    {times.map((time) => {
                      const point = points.get(`${time}/${threshold}`)!
                      const key = `${time}/${threshold}`
                      const active = key === `${selected.checkpoint_local}/${selected.threshold_cents}`
                      return <button key={key} type="button" onClick={() => onSelect(key)} className={`shrink-0 rounded-[1px] ${active ? 'ring-2 ring-amber-500 ring-offset-1 ring-offset-surface' : 'hover:ring-1 hover:ring-slate-500'}`} style={{ backgroundColor: heatColor(valueFor(point, metric), metric, study.grid), width: CELL_SIZE, height: CELL_SIZE }} aria-label={`${time}，阈值 ${threshold}¢；${selectedMetric.label} ${metricValue(point, metric)}；有效 checkpoint 市场日 ${point.checkpoint_days}/${study.analysis_population.market_dates}`} title={`${time} / ${threshold}¢ · ${selectedMetric.label} ${metricValue(point, metric)} · 有效市场日 ${point.checkpoint_days}/${study.analysis_population.market_dates}`} />
                    })}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex gap-1.5">
              <div className="shrink-0" style={{ width: THRESHOLD_LABEL_WIDTH }} />
              <div className="relative shrink-0" style={{ width: times.length * CELL_PITCH, height: 14 }}>
                {times.map((time, index) => index % 6 === 0
                  ? <span key={time} className="absolute top-0 font-mono text-[11px] tabular-nums text-subtle-foreground" style={{ left: index * CELL_PITCH }}>{time}</span>
                  : null)}
              </div>
            </div>
          </div>
        </div>
        <p className="mt-1 font-mono text-[11px] leading-5 text-subtle-foreground">纵轴阈值（¢），横轴当地 checkpoint；灰色表示该规则没有可计算的代理收益。点击格子查看该条生产模拟规则，每个城市日最多一笔。</p>
      </section>

      <section className="px-3 py-2 sm:px-4">
        <TableHeader className="grid-cols-[minmax(0,1fr)_auto] border-b-0 bg-transparent px-0 py-0">
          <span>数据范围</span>
          <span className="text-right">描述性统计</span>
        </TableHeader>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{study.market_date_range.start} 至 {study.market_date_range.end} · {study.analysis_population.market_dates} 个已结算市场日 · 1 分钟价格粒度 · 最长陈旧 {study.max_staleness_minutes} 分钟。{study.price_basis}</p>
      </section>
    </div>
  )
}
