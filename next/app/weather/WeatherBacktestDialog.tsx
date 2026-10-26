'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

import type { WeatherCity } from './cities'
import type { BacktestGridPoint, WeatherBacktestStudy } from './backtest-studies'
import { WEATHER_HIGH_PRICE_BACKTEST_FILES } from './backtest-studies'
import { useIntervalClock } from './use-interval-clock'
import { beijingClock, checkpointColumnIndex, countdownState, formatCountdown, localMinutesOfDay, zonedClockParts } from './weather-clock'
import { ConsoleMessage, DetailRow, ReportDrawer, StatusPill, TableHeader } from './weather-ui'

type BacktestResponse = { success: boolean; study?: WeatherBacktestStudy; error?: string }
type Metric = 'pnl' | 'signals' | 'hitRate' | 'failureRate' | 'displayPrice'

const METRICS: Array<{ id: Metric; label: string; short: string }> = [
  { id: 'pnl', label: '累计 1 USD 代理收益', short: '收益' },
  { id: 'signals', label: '信号数', short: '信号' },
  { id: 'hitRate', label: '命中率', short: '命中率' },
  { id: 'failureRate', label: '最终落败率', short: '落败率' },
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
 * 热力图上方轨道里的金色倒三角：落在「该城市当地现在」对应的那一格上。
 *
 * - 只要当地现在落在 10:00–17:00 网格内就画；超出网格（清晨、夜间）不画，轨道高度照旧占位。
 *   当日 checkpoint 是否已过**不影响**它是否显示——它标的是「现在在哪一格」，
 *   不是「离 checkpoint 还有多久」，所以卡片显示「今日已过」时游标照常存在。
 * - 三角形中心对准列中心，位置只由当地钟点决定；每秒最多前进 1/5 格，用 CSS 过渡走成滑动。
 * - 当地进入 checkpoint 前 15 分钟时转成琥珀色提示。
 * - 横轴时间由同行的 LocalTimeAxis 负责，和本组件的显示条件无关。
 */
function LocalTimePlayhead({ times, localClock, timezone, beijingNote }: {
  times: string[]
  localClock: string
  timezone: string
  beijingNote: string | null
}) {
  const now = useIntervalClock(1_000)
  const range = checkpointRange(times)
  const checkpointMinutes = localMinutesOfDay(localClock)
  const countdown = countdownState(localClock, timezone, now)
  const clockNow = zonedClockParts(timezone, now)
  const nowMinutes = clockNow.hour * 60 + clockNow.minute
  const column = range ? checkpointColumnIndex(nowMinutes, range) : null
  if (!countdown || column == null || checkpointMinutes == null) return null

  const left = column * CELL_PITCH + CELL_SIZE / 2
  const clockText = formatLocalClock(timezone, now) ?? localClock
  const title = [
    `当地 ${clockText}（${timezone}）`,
    // checkpoint 今日已过时，倒计时指的是明天那一次，标清楚避免和「现在在哪一格」混淆。
    `距最佳回测时间 ${localClock}${countdown.targetsToday ? '' : '（次日）'} 还有 ${formatCountdown(countdown.remainingMs)}`,
    nowMinutes < checkpointMinutes ? '当前位置在最佳回测时间之前' : '当前位置在最佳回测时间之后',
    beijingNote ? `最佳回测时间折合北京时间 ${beijingNote.replace(/^BJ /, '')}` : null,
  ].filter((item): item is string => Boolean(item)).join('；')

  return (
    // 只画三角；容器宽度、高度与横轴时间由外层的 LocalTimeAxis 行负责。
    <div
      role="img"
      aria-label={title}
      title={title}
      className="absolute -translate-x-1/2 transition-[left] ease-linear"
      style={{ left, top: 0, transitionDuration: `${PLAYHEAD_TRANSITION_MS}ms` }}
    >
      <span className={`block h-[10px] w-0 border-x-[5px] border-t-[10px] border-x-transparent ${countdown.imminent ? 'border-t-amber-500' : 'border-t-yellow-500'}`} />
    </div>
  )
}

/**
 * 横轴时间刻度：贴在轨道底部，与 checkpoint 网格列中心对齐。
 * 它不参与游标的显示条件——当地超出 10:00–17:00、checkpoint 今日已过，刻度都照常显示。
 */
function LocalTimeAxis({ times }: { times: string[] }) {
  return (
    <>
      {times.map((time, index) => index % 6 === 0
        ? <span key={time} className="absolute bottom-0 -translate-x-1/2 font-mono text-[11px] tabular-nums text-subtle-foreground" style={{ left: index * CELL_PITCH + CELL_SIZE / 2 }}>{time}</span>
        : null)}
    </>
  )
}

function valueFor(point: BacktestGridPoint, metric: Metric) {
  if (metric === 'pnl') return point.total_stake_proxy_pnl_usd
  if (metric === 'signals') return point.signals
  if (metric === 'hitRate') return point.hit_rate
  if (metric === 'failureRate') return point.failure_rate ?? (point.signals ? (point.signals - point.wins) / point.signals : null)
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
  if (metric === 'failureRate') return `hsl(2 66% ${94 - ratio * 42}%)`
  return metric === 'displayPrice'
    ? `hsl(38 82% ${94 - ratio * 38}%)`
    : `hsl(173 52% ${94 - ratio * 42}%)`
}

function metricValue(point: BacktestGridPoint, metric: Metric) {
  const value = valueFor(point, metric)
  if (value == null) return '—'
  if (metric === 'pnl') return formatPnl(value)
  if (metric === 'hitRate' || metric === 'failureRate') return `${(value * 100).toFixed(1)}%`
  if (metric === 'displayPrice') return `${value.toFixed(1)}¢`
  return `${value}`
}

export function WeatherBacktestDialog({ city, topTierPriceCents = null, onClose }: { city: WeatherCity; topTierPriceCents?: number | null; onClose: () => void }) {
  const [study, setStudy] = useState<WeatherBacktestStudy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [metric, setMetric] = useState<Metric>('pnl')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [variant, setVariant] = useState<'standard' | 'high-price'>('standard')
  // 热力图游标需要秒级精度：它表示「该城市当地现在位于哪一格」。
  const now = useIntervalClock(1_000)

  useEffect(() => {
    const controller = new AbortController()
    setStudy(null)
    setError(null)
    void (async () => {
      try {
        const response = await fetch(`/api/weather-backtests/${city.id}${variant === 'high-price' ? '?study=high-price' : ''}`, { cache: 'no-store', signal: controller.signal })
        const payload = await response.json() as BacktestResponse
        if (controller.signal.aborted) return
        if (!response.ok || !payload.success || !payload.study) throw new Error(payload.error || '回测数据加载失败')
        setStudy(payload.study)
        setSelectedKey(`${payload.study.selected_by_full_sample_stake_proxy_pnl.checkpoint_local}/${payload.study.selected_by_full_sample_stake_proxy_pnl.threshold_cents}`)
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '回测数据加载失败')
      }
    })()
    return () => controller.abort()
  }, [city.id, variant])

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
      {WEATHER_HIGH_PRICE_BACKTEST_FILES[city.id] ? <div className="flex gap-2 border-b border-border px-4 py-2" role="group" aria-label="回测范围">
        {(['standard', 'high-price'] as const).map((value) => <button key={value} type="button" aria-pressed={variant === value} onClick={() => setVariant(value)} className={`rounded border border-border px-2 py-1 text-sm ${variant === value ? 'bg-teal-700 text-white' : ''}`}>{value === 'standard' ? '标准 60–85¢' : '高价研究 80–95¢'}</button>)}
      </div> : null}
      {error ? <ConsoleMessage tone="warn" text={<><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</>} /> : null}
      {!study && !error ? <ConsoleMessage text="正在读取回测 JSON…" /> : null}
      {study && selected ? <BacktestMap study={study} metric={metric} onMetricChange={setMetric} selected={selected} onSelect={setSelectedKey} timezone={city.timezone} beijingNote={beijingNote} now={now} topTierPriceCents={topTierPriceCents} /> : null}
    </ReportDrawer>
  )
}

/** checkpoint 网格的时间范围与步长；times 必须是从早到晚的当地钟点，无法解析时返回 null。 */
function checkpointRange(times: string[]) {
  const fromMinutes = localMinutesOfDay(times[0])
  const toMinutes = localMinutesOfDay(times[times.length - 1])
  const stepMinutes = fromMinutes != null && toMinutes != null && times.length > 1 ? (toMinutes - fromMinutes) / (times.length - 1) : 0
  return fromMinutes != null && toMinutes != null && stepMinutes > 0 ? { fromMinutes, toMinutes, stepMinutes } : null
}

function BacktestMap({ study, metric, onMetricChange, selected, onSelect, timezone, beijingNote, now, topTierPriceCents }: { study: WeatherBacktestStudy; metric: Metric; onMetricChange: (metric: Metric) => void; selected: BacktestGridPoint; onSelect: (key: string) => void; timezone: string; beijingNote: string | null; now: Date; topTierPriceCents: number | null }) {
  const times = useMemo(() => Array.from(new Set(study.grid.map((point) => point.checkpoint_local))), [study])
  const thresholds = useMemo(() => Array.from(new Set(study.grid.map((point) => point.threshold_cents))).sort((left, right) => right - left), [study])
  const points = useMemo(() => new Map(study.grid.map((point) => [`${point.checkpoint_local}/${point.threshold_cents}`, point])), [study])
  const selectedMetric = METRICS.find((item) => item.id === metric)!
  const selectedPnl = selected.total_stake_proxy_pnl_usd
  const best = study.selected_by_full_sample_stake_proxy_pnl
  const isFullSampleBest = selected.checkpoint_local === best.checkpoint_local && selected.threshold_cents === best.threshold_cents
  // 卡片把「当前高档位」的 YES 显示价带进来：落在阈值网格内就标在原处，超出网格夹到边界
  // （> 85¢ → 85¢，< 60¢ → 60¢），再对齐到网格里最近的整数档。
  const priceMarkCents = useMemo(() => {
    if (topTierPriceCents == null || !thresholds.length) return null
    const minimum = thresholds[thresholds.length - 1]
    const maximum = thresholds[0]
    const clamped = Math.min(Math.max(topTierPriceCents, minimum), maximum)
    return thresholds.reduce((nearest, value) => Math.abs(value - clamped) < Math.abs(nearest - clamped) ? value : nearest, thresholds[0])
  }, [thresholds, topTierPriceCents])
  const priceClamped = priceMarkCents != null && topTierPriceCents != null && priceMarkCents !== topTierPriceCents
  const priceRow = priceMarkCents == null ? -1 : thresholds.indexOf(priceMarkCents)
  // 方框落在「当地现在」所在的那一列：当地现在不在 10:00–17:00 网格内（清晨、夜间）就不显示，
  // 在网格内则吸附到最近的 checkpoint 列，和横轴刻度、上方游标对齐。
  const range = checkpointRange(times)
  const clockNow = zonedClockParts(timezone, now)
  const nowMinutes = clockNow.hour * 60 + clockNow.minute
  const nowColumn = range ? checkpointColumnIndex(nowMinutes, range) : null
  const priceColumn = nowColumn == null ? null : Math.min(Math.max(Math.round(nowColumn), 0), times.length - 1)
  const nowClock = Number.isFinite(clockNow.hour) && Number.isFinite(clockNow.minute)
    ? `${String(clockNow.hour).padStart(2, '0')}:${String(clockNow.minute).padStart(2, '0')}`
    : null
  const priceMarked = priceRow >= 0 && priceColumn != null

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
          <DetailRow label="最终落败 / 信号" value={`${selected.signals - selected.wins} / ${selected.signals}`} />
          <DetailRow label="最终落败率" value={metricValue(selected, 'failureRate')} />
          {selected.failure_rate_upper_95 != null ? <DetailRow label="失败率单侧95%上界" value={`${(selected.failure_rate_upper_95 * 100).toFixed(1)}%（二项近似）`} /> : null}
          <DetailRow label="平均显示价" value={selected.mean_display_price_cents == null ? '—' : `${selected.mean_display_price_cents.toFixed(1)}¢`} />
          <DetailRow label="即时 / 后续触发" value={`${selected.checkpoint_entries} / ${selected.later_entries}`} />
          <DetailRow label="有效市场日" value={`${selected.checkpoint_days} / ${study.analysis_population.market_dates}`} />
          {selected.excluded_days != null ? <DetailRow label="剔除市场日" value={`${selected.excluded_days}`} /> : null}
        </dl>
        {selected.statuses ? <p className="mt-1 text-[13px] leading-5 text-muted-foreground">未触发 {selected.statuses.no_signal_before_end ?? 0} 日；起点缺新鲜面板 {selected.statuses.no_fresh_panel_at_checkpoint ?? 0} 日；监控缺口 {selected.statuses.monitoring_panel_gap ?? 0} 日。剔除日不计作未交易或成功。</p> : null}
      </div>

      <section className="border-b border-border px-3 py-2 sm:px-4">
        <TableHeader className="grid-cols-[minmax(0,1fr)_auto] border-b-0 bg-transparent px-0 py-0">
          <span>时间 × 阈值热力图</span>
          <span className="text-right">{selectedMetric.label} · {metric === 'failureRate' ? '红深表示落败率高' : '红低绿高'}</span>
        </TableHeader>
        <div className="mt-1.5 overflow-x-auto overscroll-x-contain pb-1">
          <div className="min-w-max">
            <div className="flex gap-1.5">
              {/*
                「游标 + 横轴时间」合成一行放在热力图上方：这一段高度始终占位，
                因此游标或刻度缺失时热力图也不会上下跳动。
              */}
              <div className="shrink-0" style={{ width: THRESHOLD_LABEL_WIDTH, height: PLAYHEAD_TRACK_HEIGHT + 14 }} />
              <div className="relative shrink-0" style={{ width: times.length * CELL_PITCH, height: PLAYHEAD_TRACK_HEIGHT + 14 }}>
                <LocalTimePlayhead times={times} localClock={selected.checkpoint_local} timezone={timezone} beijingNote={beijingNote} />
                <LocalTimeAxis times={times} />
              </div>
            </div>
            <div className="flex gap-1.5">
              <div className="shrink-0" style={{ width: THRESHOLD_LABEL_WIDTH }}>
                {thresholds.map((threshold) => <div key={threshold} className={`flex items-center justify-end pr-1 font-mono text-[11px] tabular-nums ${threshold === priceMarkCents ? 'font-semibold text-sky-700 dark:text-sky-400' : 'text-subtle-foreground'}`} style={{ height: CELL_SIZE, marginBottom: 2 }}>{threshold}</div>)}
              </div>
              <div className="relative shrink-0" style={{ width: times.length * CELL_PITCH }}>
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
                {/*
                  当前高档位方框：叠在「当地现在所在列 × 当前价格档行」的格子上。
                  用绝对定位覆盖而不是给格子加 ring，好处是它每秒跟着时钟走列时不会影响格子布局；
                  pointer-events-none 让点击照常落到下面的格子上。
                */}
                {priceMarked ? (
                  <span aria-hidden className="pointer-events-none absolute rounded-[1px] ring-2 ring-sky-600 ring-offset-1 ring-offset-surface dark:ring-sky-400" style={{ left: priceColumn! * CELL_PITCH, top: priceRow * (CELL_SIZE + 2), width: CELL_SIZE, height: CELL_SIZE }} />
                ) : null}
              </div>
            </div>
          </div>
        </div>
        {priceMarkCents != null ? (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[11px] tabular-nums">
            <span aria-hidden className={`inline-block rounded-[1px] ring-2 ring-offset-1 ring-offset-surface ${priceMarked ? 'ring-sky-600 dark:ring-sky-400' : 'ring-slate-300 dark:ring-slate-600'}`} style={{ width: CELL_SIZE, height: CELL_SIZE }} />
            <span className={priceMarked ? 'text-sky-700 dark:text-sky-400' : 'text-subtle-foreground'}>当前高档位 {topTierPriceCents}¢</span>
            {priceClamped ? <span className="text-subtle-foreground">已固定在 {priceMarkCents}¢（阈值网格 {thresholds[thresholds.length - 1]}–{thresholds[0]}¢）</span> : null}
            <span className="text-subtle-foreground">{priceMarked ? `标在当地现在${nowClock ? ` ${nowClock}` : ''}所在的时间格` : '当地现在不在 10:00–17:00 网格内，未标记'}</span>
          </p>
        ) : null}
        <p className="mt-1 font-mono text-[11px] leading-5 text-subtle-foreground">纵轴阈值（¢），横轴当地 checkpoint；灰色表示该规则没有可计算的代理收益。点击格子查看该条生产模拟规则，每个城市日最多一笔。金色倒三角表示该城市当地当前所处的时间格，超出 10:00–17:00 时不显示。{priceMarkCents != null ? '蓝色方框是卡片带入的当前高档位显示价，落在当地现在所在的时间格、与横轴刻度对齐；当地现在超出 10:00–17:00 时不显示。' : ''}</p>
      </section>

      <section className="px-3 py-2 sm:px-4">
        <TableHeader className="grid-cols-[minmax(0,1fr)_auto] border-b-0 bg-transparent px-0 py-0">
          <span>数据范围</span>
          <span className="text-right">描述性统计</span>
        </TableHeader>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{study.market_date_range.start} 至 {study.market_date_range.end} · {study.analysis_population.market_dates} 个已结算市场日 · 1 分钟价格粒度 · 最长陈旧 {study.max_staleness_minutes} 分钟。{study.price_basis}</p>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">最终落败指所选档位不是最终赢家，不代表已确认后续升温翻档。每条规则每天最多一次，不合并网格交易。全样本最优为历史描述；失败率上界未校正日间相关性与参数选择，不能保证未来表现。</p>
      </section>
    </div>
  )
}
