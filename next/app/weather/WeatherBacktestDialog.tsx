'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, BarChart3, X } from 'lucide-react'

import type { WeatherCity } from './cities'
import type { BacktestGridPoint, WeatherBacktestStudy } from './backtest-studies'

type BacktestResponse = { success: boolean; study?: WeatherBacktestStudy; error?: string }
type Metric = 'pnl' | 'signals' | 'hitRate' | 'displayPrice'

const METRICS: Array<{ id: Metric; label: string }> = [
  { id: 'pnl', label: '累计 1 USD 代理收益' },
  { id: 'signals', label: '信号数' },
  { id: 'hitRate', label: '命中率' },
  { id: 'displayPrice', label: '平均显示价' },
]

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
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 px-3 py-4 backdrop-blur-sm" onMouseDown={onClose}>
      <section role="dialog" aria-modal="true" aria-label={`${city.nameCn} 历史回测`} className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0"><div className="flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-400"><BarChart3 size={14} />历史回测</div><h2 className="mt-1 text-base font-semibold text-foreground">{city.nameCn} · {city.airportCode}</h2><p className="text-xs text-subtle-foreground">全量已结算市场日的描述性统计；决策时间均为 {city.timezone}。</p></div>
          <button type="button" onClick={onClose} className="rounded-md border border-border p-1.5 text-muted-foreground hover:bg-surface-muted" aria-label="关闭"><X size={16} /></button>
        </header>
        <div className="min-h-0 overflow-y-auto p-4">{error ? <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-800"><AlertTriangle size={16} />{error}</div> : null}{!study && !error ? <p className="py-16 text-center text-sm text-muted-foreground">正在读取回测 JSON…</p> : null}{study && selected ? <BacktestMap study={study} metric={metric} onMetricChange={setMetric} selected={selected} onSelect={setSelectedKey} /> : null}</div>
      </section>
    </div>
  )
}

function BacktestMap({ study, metric, onMetricChange, selected, onSelect }: { study: WeatherBacktestStudy; metric: Metric; onMetricChange: (metric: Metric) => void; selected: BacktestGridPoint; onSelect: (key: string) => void }) {
  const times = useMemo(() => Array.from(new Set(study.grid.map((point) => point.checkpoint_local))), [study])
  const thresholds = useMemo(() => Array.from(new Set(study.grid.map((point) => point.threshold_cents))).sort((left, right) => right - left), [study])
  const points = useMemo(() => new Map(study.grid.map((point) => [`${point.checkpoint_local}/${point.threshold_cents}`, point])), [study])
  const selectedMetric = METRICS.find((item) => item.id === metric)!

  return <div>
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-muted pb-3"><div><p className="text-sm font-semibold text-foreground">时间 × 阈值</p><p className="mt-0.5 text-xs text-muted-foreground">点击格子查看该条完整生产模拟规则；每个城市日最多一笔。</p></div><div className="flex flex-wrap gap-1" role="group" aria-label="热力图指标">{METRICS.map((item) => <button key={item.id} type="button" onClick={() => onMetricChange(item.id)} aria-pressed={metric === item.id} className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${metric === item.id ? 'border-teal-700 bg-teal-700 text-white dark:border-teal-500 dark:bg-teal-500 dark:text-slate-950' : 'border-border text-muted-foreground hover:bg-surface-muted'}`}>{item.label}</button>)}</div></div>
    <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_220px]">
      <div className="min-w-0"><div className="mb-2 flex items-center justify-between gap-3"><p className="font-mono text-[11px] text-subtle-foreground">阈值（¢）</p><p className="font-mono text-[11px] text-subtle-foreground">{selectedMetric.label}：红色偏低 · 绿色偏高</p></div><p className="mb-2 text-[11px] text-subtle-foreground">灰色表示该规则没有可计算的代理收益；点击格子可查看该时点仍可用的市场日数。</p><div className="grid grid-cols-[32px_minmax(0,1fr)] gap-x-2"><div className="grid" style={{ gridTemplateRows: `repeat(${thresholds.length}, 10px)`, gap: '2px' }}>{thresholds.map((threshold) => <span key={threshold} className="self-center text-right font-mono text-[10px] text-subtle-foreground">{threshold}</span>)}</div><div className="min-w-0"><div className="grid" style={{ gridTemplateColumns: `repeat(${times.length}, minmax(4px, 1fr))`, gridTemplateRows: `repeat(${thresholds.length}, 10px)`, gap: '2px' }}>{thresholds.flatMap((threshold) => times.map((time) => {
        const point = points.get(`${time}/${threshold}`)!
        const key = `${time}/${threshold}`
        const active = key === `${selected.checkpoint_local}/${selected.threshold_cents}`
        return <button key={key} type="button" onClick={() => onSelect(key)} className={`min-w-0 rounded-[1px] ${active ? 'ring-2 ring-amber-500 ring-offset-1 ring-offset-surface' : 'hover:ring-1 hover:ring-slate-500'}`} style={{ backgroundColor: heatColor(valueFor(point, metric), metric, study.grid) }} aria-label={`${time}，阈值 ${threshold}¢；${selectedMetric.label} ${metricValue(point, metric)}；有效 checkpoint 市场日 ${point.checkpoint_days}/${study.analysis_population.market_dates}`} title={`${time} / ${threshold}¢ · ${selectedMetric.label} ${metricValue(point, metric)} · 有效市场日 ${point.checkpoint_days}/${study.analysis_population.market_dates}`} />
      }))}</div><div className="mt-2 grid" style={{ gridTemplateColumns: `repeat(${times.length}, minmax(4px, 1fr))` }}>{times.map((time, index) => <span key={time} className="h-4 -translate-x-1/2 whitespace-nowrap font-mono text-[10px] text-subtle-foreground">{index % 6 === 0 ? time : ''}</span>)}</div></div></div></div>
      <aside className="rounded-lg border border-border bg-surface-muted p-3"><p className="font-mono text-[11px] text-teal-700 dark:text-teal-400">当前规则</p><h3 className="mt-1 text-xl font-semibold tracking-tight text-foreground">{selected.checkpoint_local} / ≥{selected.threshold_cents}¢</h3><p className={`mt-2 font-mono text-2xl font-semibold ${selected.total_stake_proxy_pnl_usd != null && selected.total_stake_proxy_pnl_usd >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-700 dark:text-rose-400'}`}>{formatPnl(selected.total_stake_proxy_pnl_usd)}</p><p className="mt-0.5 text-xs text-muted-foreground">累计固定 1 USD 价格序列代理收益</p><dl className="mt-3 divide-y divide-border-muted border-y border-border-muted"><Detail label="有效 checkpoint 市场日" value={`${selected.checkpoint_days} / ${study.analysis_population.market_dates}`} /><Detail label="信号" value={`${selected.signals} 笔`} /><Detail label="命中率" value={selected.hit_rate == null ? '—' : `${(selected.hit_rate * 100).toFixed(1)}%`} /><Detail label="平均显示价" value={selected.mean_display_price_cents == null ? '—' : `${selected.mean_display_price_cents.toFixed(1)}¢`} /><Detail label="即时 / 后续触发" value={`${selected.checkpoint_entries} / ${selected.later_entries}`} /></dl></aside>
    </div>
    <div className="mt-4 rounded-lg border border-border-muted bg-surface-muted px-3 py-2 text-xs leading-5 text-muted-foreground"><span className="font-medium text-foreground">数据范围：</span>{study.market_date_range.start} 至 {study.market_date_range.end} · {study.analysis_population.market_dates} 个已结算市场日 · 1 分钟价格粒度 · 最长陈旧 {study.max_staleness_minutes} 分钟。{study.price_basis}</div>
  </div>
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-3 py-2"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-mono text-xs font-medium text-foreground">{value}</dd></div>
}
