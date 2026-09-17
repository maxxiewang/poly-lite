'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

import type { WeatherCity } from './cities'
import type { BacktestGridPoint, WeatherBacktestStudy } from './backtest-studies'
import { useIntervalClock } from './use-interval-clock'
import { beijingClock, checkpointColumnIndex, countdownState, formatCountdown, localMinutesOfDay, zonedClockParts } from './weather-clock'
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
/** 时间游标轨道的高度（px）：一个格子高 + 一点余量。 */
const PLAYHEAD_TRACK_HEIGHT = 13
/** 时间游标的移动动画时长；比 1s 的刷新略短，保证每秒都走完这一段。 */
const PLAYHEAD_TRANSITION_MS = 900

/** 城市当地墙钟时间，精确到秒；用于游标的 hover 说明和抽屉表头。 */
function formatLocalClock(timezone: string, at: Date) {
  const parts = zonedClockParts(timezone, at)
  if (![parts.hour, parts.minute, parts.second].every((value) => Number.isFinite(value))) return null
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:${String(parts.second).padStart(2, '0')}`
}

/** 时差标签：+1 = 当地比北京早 1 小时，-2:30 = 晚 2 小时 30 分。 */
function formatBeijingOffset(offsetMinutes: number) {
  const sign = offsetMinutes > 0 ? '+' : '-'
  const total = Math.abs(offsetMinutes)
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return `${sign}${hours}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`
}

/**
 * 热力图上方的游标轨道：金色倒三角落在「该城市当地现在」对应的那一格上。
 *
 * - 轨道只画游标，不画横轴时间；横轴时间固定在热力图下方单独一行，任何情况下都不会消失。
 * - 当地当前钟点不在 10:00–17:00 网格范围内（含当日 checkpoint 已过之后的夜间）时
 *   游标不渲染，但轨道高度照旧占位，热力图不会上下跳动。
 * - 三角形中心对准列中心，位置只由当地钟点决定；每秒最多前进 1/5 格，用 CSS 过渡走成滑动。
 * - 当地进入 checkpoint 前 15 分钟时转成琥珀色提示。
 */
function LocalTimePlayhead({ times, localClock, timezone, beijingNote }: {
  times: string[]
  localClock: string
  timezone: string
  beijingNote: string | null
}) {
  const now = useIntervalClock(1_000)
  const fromMinutes = localMinutesOfDay(times[0])
  const toMinutes = localMinutesOfDay(times[times.length - 1])
  const checkpointMinutes = localMinutesOfDay(localClock)
  const stepMinutes = fromMinutes != null && toMinutes != null && times.length > 1 ? (toMinutes - fromMinutes) / (times.length - 1) : 0
  const countdown = countdownState(localClock, timezone, now)
  const clockNow = zonedClockParts(timezone, now)
  const nowMinutes = clockNow.hour * 60 + clockNow.minute
  const column = fromMinutes != null && toMinutes != null
    ? checkpointColumnIndex(nowMinutes, { fromMinutes, toMinutes, stepMinutes })
    : null
  if (!countdown || column == null || checkpointMinutes == null) return null
  // 当地窗口之外（清晨或 checkpoint 之后）不显示游标：宁可什么都不画，也不要指错格子。
  if (countdown.passedToday) return null

  const left = column * CELL_PITCH + CELL_SIZE / 2
  const clockText = formatLocalClock(timezone, now) ?? localClock
  const title = [
    `当地 ${clockText}（${timezone}）`,
    `距最佳回测时间 ${localClock} 还有 ${formatCountdown(countdown.remainingMs)}`,
    nowMinutes < checkpointMinutes ? '当前位置在最佳回测时间之前' : '当前位置在最佳回测时间之后',
    beijingNote ? `最佳回测时间折合北京时间 ${beijingNote.replace(/^BJ /, '')}` : null,
  ].filter((item): item is string => Boolean(item)).join('；')

  return (
    // 只占游标轨道的高度；横轴时间由热力图下方那一行负责，两处都不会互相遮挡。
    <div className="relative shrink-0" style={{ width: times.length * CELL_PITCH, height: PLAYHEAD_TRACK_HEIGHT }}>
      <div
        role="img"
        aria-label={title}
        title={title}
        className="absolute -translate-x-1/2 transition-[left] ease-linear"
        style={{ left, top: 0, transitionDuration: `${PLAYHEAD_TRANSITION_MS}ms` }}
      >
        <span className={`block h-[10px] w-0 border-x-[5px] border-t-[10px] border-x-transparent ${countdown.imminent ? 'border-t-amber-500' : 'border-t-yellow-500'}`} />
      </div>
    </div>
  )
}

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
  // 热力图游标需要秒级精度：它表示「该城市当地现在位于哪一格」。
  const now = useIntervalClock(1_000)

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
  const localNow = formatLocalClock(city.timezone, now)
  // 游标是按「当地现在」落格的，所以表头把同一个读数写出来，避免用户去猜游标依据。
  const meta = [
    '全量已结算市场日的描述性统计',
    `决策时间 ${city.timezone}`,
    study ? `${study.analysis_population.market_dates} 个已结算市场日` : '读取中',
    localNow ? `当地现在 ${localNow}` : null,
  ].filter((item): item is string => Boolean(item)).join(' · ')
  const beijingCheckpoint = selected ? beijingClock(selected.checkpoint_local, city.timezone, now) : null
  const beijingNote = beijingCheckpoint
    ? `BJ ${beijingCheckpoint.clock}${beijingCheckpoint.offsetMinutes !== 0 ? `(${formatBeijingOffset(beijingCheckpoint.offsetMinutes)})` : ''}`
    : null

  return (
    <ReportDrawer
      ariaLabel={`${city.nameCn} 历史回测`}
      title={`${city.nameCn} · ${city.airportCode}`}
      subtitle="历史回测"
      meta={meta}
      onClose={onClose}
    >
      {error ? <ConsoleMessage tone="warn" text={<><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</>} /> : null}
      {!study && !error ? <ConsoleMessage text="正在读取回测 JSON…" /> : null}
      {study && selected ? <BacktestMap study={study} metric={metric} onMetricChange={setMetric} selected={selected} onSelect={setSelectedKey} timezone={city.timezone} beijingNote={beijingNote} /> : null}
    </ReportDrawer>
  )
}

function BacktestMap({ study, metric, onMetricChange, selected, onSelect, timezone, beijingNote }: { study: WeatherBacktestStudy; metric: Metric; onMetricChange: (metric: Metric) => void; selected: BacktestGridPoint; onSelect: (key: string) => void; timezone: string; beijingNote: string | null }) {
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
              {/*
                热力图上方固定留出游标轨道的高度：轨道始终占用同一段空间，
                因此当地超出 10:00–17:00 时游标消失，热力图也不会上下跳动。
              */}
              <div className="shrink-0" style={{ width: THRESHOLD_LABEL_WIDTH, height: PLAYHEAD_TRACK_HEIGHT }} />
              <LocalTimePlayhead times={times} localClock={selected.checkpoint_local} timezone={timezone} beijingNote={beijingNote} />
            </div>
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
            {/*
              横轴时间单独成行固定在热力图下方：它不依赖游标是否在 10:00–17:00 内，
              因此任何城市、任何时刻打开抽屉都能读到 checkpoint 钟点。
            */}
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
        <p className="mt-1 font-mono text-[11px] leading-5 text-subtle-foreground">纵轴阈值（¢），横轴当地 checkpoint；灰色表示该规则没有可计算的代理收益。点击格子查看该条生产模拟规则，每个城市日最多一笔。金色倒三角表示该城市当地当前所处的时间格，超出 10:00–17:00 时不显示。</p>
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
