'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BarChart3, RefreshCw } from 'lucide-react'

import { AirportReportsDialog } from './AirportReportsDialog'
import { WeatherBacktestDialog } from './WeatherBacktestDialog'
import { hasWeatherBacktest, type WeatherBacktestHighlight } from './backtest-studies'
import { weatherCities, type WeatherCity } from './cities'
import { ConsoleMessage, SectionTitle, StatusPill, TableHeader, TableRow } from './weather-ui'

type MetarRow = { observedAtUtc: string; observedAtLocal: string; tempC: number | null; dewpointC: number | null; rawText: string }
type Market = { id: string; label: string; yesPrice: number | null; noPrice: number | null; volume: number | null; liquidity: number | null; acceptingOrders: boolean; updatedAt: string | null }
type WeatherCard = { city: WeatherCity; date: string; eventHref: string; eventTitle: string | null; metarRows: MetarRow[]; markets: Market[]; errors: string[]; backtest: WeatherBacktestHighlight | null }
type DashboardResponse = { success: boolean; generatedAt: string; cards: WeatherCard[] }

const REGION_OPTIONS: Array<{ key: WeatherCity['region']; label: string }> = [
  { key: 'asia', label: '亚' },
  { key: 'europe', label: '欧' },
  { key: 'america', label: '美' },
]

const TIER_COLUMNS = 'grid-cols-[minmax(0,1fr)_58px_58px] sm:grid-cols-[minmax(0,1fr)_64px_58px_58px]'

function formatPrice(value: number | null) {
  return value == null ? '--' : `${Math.round(value * 100)}¢`
}

function formatTemperature(value: number | null) {
  return value == null ? '--' : `${value.toFixed(0)}°C`
}

function formatBacktestPnl(value: number | null) {
  if (value == null) return '—'
  return `${value >= 0 ? '+' : '−'}$${Math.abs(value).toFixed(2)}`
}

function formatLocalTime(city: WeatherCity, now: Date) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: city.timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(now)
}

/** METAR 标称发布时间：只保留 UTC 分钟（如 00/30），与卡片表头的其余文字同字号同字重。 */
function formatMetarReportSchedule(city: WeatherCity) {
  const minutes = city.metarReportMinutes.map((minute) => String(minute).padStart(2, '0')).join('/')
  return minutes || '未配置'
}

const BEIJING_TIME_ZONE = 'Asia/Shanghai'

/** 读取某个瞬间在指定时区的日历字段；h23 避免午夜被格式化成 24 时。 */
function zonedClockParts(timeZone: string, at: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(at)
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute'), second: value('second') }
}

/**
 * 回测 checkpoint 是目标城市当地钟点（HH:MM）；这里换算成同一瞬间的北京时间，
 * 并给出该城市相对北京的时差分钟数（正数=当地比北京早）。偏移取参考瞬间在该城市
 * 时区的规则，因此夏令时按参考日期生效。
 */
function beijingClock(localClock: string | undefined, timeZone: string, reference: Date) {
  const match = /^(\d{1,2}):(\d{2})$/.exec((localClock ?? '').trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  const referenceSeconds = Math.floor(reference.getTime() / 1000) * 1000
  const local = zonedClockParts(timeZone, new Date(referenceSeconds))
  if (![local.year, local.month, local.day, local.hour, local.minute, local.second].every((value) => Number.isFinite(value))) return null
  const offsetMs = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - referenceSeconds
  const instant = new Date(Date.UTC(local.year, local.month - 1, local.day, hour, minute) - offsetMs)
  const beijing = zonedClockParts(BEIJING_TIME_ZONE, instant)
  if (!Number.isFinite(beijing.hour) || !Number.isFinite(beijing.minute)) return null
  const clock = `${String(beijing.hour).padStart(2, '0')}:${String(beijing.minute).padStart(2, '0')}`
  const dayOffset = Math.round((Date.UTC(beijing.year, beijing.month - 1, beijing.day) - Date.UTC(local.year, local.month - 1, local.day)) / 86_400_000)
  const offsetMinutes = hour * 60 + minute - (beijing.hour * 60 + beijing.minute + dayOffset * 1_440)
  return { clock, dayOffset, offsetMinutes }
}

/** 时差标签：+1 = 当地比北京早 1 小时（东京），-3 = 晚 3 小时（卡拉奇），-2:30 = 晚 2 小时 30 分（勒克瑙）。 */
function formatBeijingOffset(offsetMinutes: number) {
  const sign = offsetMinutes > 0 ? '+' : '-'
  const total = Math.abs(offsetMinutes)
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return `${sign}${hours}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`
}

function formatOffsetDuration(offsetMinutes: number) {
  const hours = Math.floor(offsetMinutes / 60)
  const minutes = offsetMinutes % 60
  if (!hours) return `${minutes} 分钟`
  return minutes ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`
}

function formatGeneratedAt(iso: string | undefined) {
  if (!iso) return '--'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '--'
  return date.toLocaleTimeString('zh-CN', { hour12: false })
}

/** 档位 label（如 16°C 或 16°C or above）里已含温度，抽出数字列做纵向对齐。 */
function labelTemperature(label: string) {
  return label.match(/-?\d+(?:\.\d+)?\s*°[CF]/)?.[0] ?? label
}

function summarizeMetar(rows: MetarRow[]) {
  const high = rows.reduce<MetarRow | undefined>((current, row) => row.tempC != null && (current?.tempC == null || row.tempC > current.tempC) ? row : current, undefined)
  return { high }
}

/**
 * 卡片表头里的回测摘要，按「标签 / 时间（当地钟点 + BJ 北京时间，括号内是当地时间相对北京的时差）/ 结果指标」
 * 三组排列：宽度够时是一行；不够时结果指标整组折到时间下方（悬挂缩进），指标之间用 · 分隔。
 */
function BacktestSummary({ backtest, beijingLabel, title, onOpen }: {
  backtest: WeatherBacktestHighlight
  beijingLabel: string | null
  title: string
  onOpen: () => void
}) {
  const hitRate = backtest.hit_rate == null ? '—' : `${(backtest.hit_rate * 100).toFixed(1)}%`
  const pnlTone = backtest.total_stake_proxy_pnl_usd == null
    ? 'font-semibold text-subtle-foreground'
    : backtest.total_stake_proxy_pnl_usd >= 0
      ? 'font-semibold text-teal-700 dark:text-teal-400'
      : 'font-semibold text-rose-700 dark:text-rose-400'

  return (
    <button type="button" onClick={onOpen} title={title} className="inline-flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 rounded-none border-0 bg-transparent p-0 text-left font-mono text-[13px] tabular-nums text-subtle-foreground hover:text-teal-700 dark:hover:text-teal-400">
      <span className="font-sans text-muted-foreground">回测</span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span className="whitespace-nowrap">{backtest.checkpoint_local}{beijingLabel ? ` ${beijingLabel}` : ''}</span>
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="whitespace-nowrap">阈值 ≥{backtest.threshold_cents}¢ ·</span>
          <span className="whitespace-nowrap">命中 {hitRate} ·</span>
          <span className="whitespace-nowrap">代理 <span className={pnlTone}>{formatBacktestPnl(backtest.total_stake_proxy_pnl_usd)}</span></span>
        </span>
      </span>
    </button>
  )
}

function CityCard({ card, now, onOpenReports, onOpenBacktest }: { card: WeatherCard; now: Date; onOpenReports: () => void; onOpenBacktest?: () => void }) {
  const { city } = card
  const metar = summarizeMetar(card.metarRows)
  const highTemperature = formatTemperature(metar.high?.tempC ?? null)
  const beijingCheckpoint = card.backtest ? beijingClock(card.backtest.checkpoint_local, city.timezone, now) : null
  // 与北京同时区的城市（如青岛）不标注时差，避免出现「15:50 BJ 15:50」这类重复。
  const beijingOffsetLabel = beijingCheckpoint && beijingCheckpoint.offsetMinutes !== 0 ? formatBeijingOffset(beijingCheckpoint.offsetMinutes) : null
  const beijingLabel = beijingCheckpoint && beijingOffsetLabel ? `BJ ${beijingCheckpoint.clock}(${beijingOffsetLabel})` : null
  const dayShiftLabel = beijingCheckpoint?.dayOffset === 1 ? '（次日）' : beijingCheckpoint?.dayOffset === -1 ? '（前一日）' : ''
  const beijingNote = beijingCheckpoint
    ? beijingCheckpoint.offsetMinutes === 0
      ? '当地即北京时间'
      : `当地比北京时间${beijingCheckpoint.offsetMinutes > 0 ? '早' : '晚'} ${formatOffsetDuration(Math.abs(beijingCheckpoint.offsetMinutes))}`
    : null
  const backtestTitle = card.backtest
    ? [
      '查看该城市全量已结算市场日的历史回测',
      `${card.backtest.checkpoint_local} 为城市当地时间（${city.timezone}）${beijingNote ? `，${beijingNote}` : ''}${beijingCheckpoint ? `，折合北京时间 ${beijingCheckpoint.clock}${dayShiftLabel}` : ''}`,
      '阈值为触发价，命中率为样本命中比例，代理为固定 1 USD 名义投入的历史显示价代理累计收益（非可成交 PnL）',
    ].join('；')
    : '查看该城市全量已结算市场日的历史回测'

  return (
    <article className={`border border-border bg-surface ${card.errors.length ? 'border-amber-300 dark:border-amber-500/40' : ''}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 border-b border-border-muted px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <a href={card.eventHref} target="_blank" rel="noreferrer" className="text-base font-semibold tracking-[-0.01em] text-foreground hover:text-teal-700 dark:hover:text-teal-400">{city.nameCn}</a>
          <span className="font-mono text-[15px] text-muted-foreground">{city.airportCode}</span>
          <span className="truncate font-mono text-[15px] font-semibold tabular-nums text-teal-700 dark:text-teal-400">{formatLocalTime(city, now)}</span>
          <span className="font-mono text-[15px] font-semibold tabular-nums text-subtle-foreground" title="METAR 标称发布时间（每小时 UTC 分钟）；实际到报时间以报文记录为准">{formatMetarReportSchedule(city)}</span>
          <span className="whitespace-nowrap text-[15px] text-muted-foreground">当日高点 <span className="font-mono font-semibold tabular-nums text-foreground">{highTemperature}</span> <span className="font-mono tabular-nums text-subtle-foreground">{metar.high?.observedAtLocal.slice(11) ?? '--'}</span></span>
          <button type="button" onClick={onOpenReports} className="cursor-pointer whitespace-nowrap rounded-none border-0 bg-transparent p-0 text-[15px] text-muted-foreground" title="查看当天 METAR 原报文与中文解读，可在抽屉内切换到 TAF">记录 <span className="font-mono font-semibold tabular-nums text-foreground">{card.metarRows.length}</span></button>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onOpenBacktest ? <button type="button" onClick={onOpenBacktest} className="inline-flex items-center gap-1 rounded-sm border border-teal-700/30 px-1.5 py-0.5 text-[13px] font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-400/30 dark:text-teal-400 dark:hover:bg-teal-400/10" title="查看该城市全量已结算市场日的历史回测"><BarChart3 size={12} />回测</button> : null}
        </div>
      </header>

      {card.errors.length ? <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[13px] leading-5 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{card.errors.join('；')}</div> : null}

      <section>
        <TableHeader className={`${TIER_COLUMNS} py-1.5`}>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px] normal-case tracking-normal text-muted-foreground">
            {card.backtest && onOpenBacktest ? <BacktestSummary backtest={card.backtest} beijingLabel={beijingLabel} title={backtestTitle} onOpen={onOpenBacktest} /> : null}
          </span>
          <span className="hidden text-right sm:inline">温度</span>
          <span className="text-right">Yes</span>
          <span className="text-right">No</span>
        </TableHeader>
        {card.markets.map((market) => {
          const temperature = labelTemperature(market.label)
          return (
            <TableRow key={market.id} className={`${TIER_COLUMNS} py-1.5`}>
              <span className="truncate text-sm text-muted-foreground" title={market.label}>{market.label}</span>
              <span className="hidden text-right font-mono text-sm font-semibold tabular-nums text-foreground sm:inline">{temperature}</span>
              <span className="text-right font-mono text-sm font-semibold tabular-nums text-teal-700 dark:text-teal-400">{formatPrice(market.yesPrice)}</span>
              <span className="text-right font-mono text-sm tabular-nums text-muted-foreground">{formatPrice(market.noPrice)}</span>
            </TableRow>
          )
        })}
        {!card.markets.length ? <ConsoleMessage text="当前没有可展示的活动档位" /> : null}
      </section>
    </article>
  )
}

export default function WeatherDashboard() {
  const [data, setData] = useState<DashboardResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(() => new Date())
  const [hiddenRegions, setHiddenRegions] = useState<WeatherCity['region'][]>([])
  const [reportDialog, setReportDialog] = useState<{ card: WeatherCard } | null>(null)
  const [backtestCity, setBacktestCity] = useState<WeatherCity | null>(null)
  const refreshInFlightRef = useRef(false)

  const refresh = useCallback(async (force = false) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true
    setLoading(true)
    try {
      const response = await fetch(`/api/weather-dashboard${force ? '?refresh=1' : ''}`, { cache: 'no-store' })
      const payload = await response.json() as DashboardResponse
      if (!response.ok || !payload.success) throw new Error('天气数据加载失败')
      setData(payload)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '天气数据加载失败')
    } finally {
      setLoading(false)
      refreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    // 卡片时钟只显示到分钟（hh:mm），对齐下一个整分钟刷新，避免每秒重渲染整页城市卡片。
    let intervalId: number | undefined
    const timeoutId = window.setTimeout(() => {
      setNow(new Date())
      intervalId = window.setInterval(() => setNow(new Date()), 60_000)
    }, 60_000 - (Date.now() % 60_000))
    return () => {
      window.clearTimeout(timeoutId)
      if (intervalId !== undefined) window.clearInterval(intervalId)
    }
  }, [])

  // The API usually preserves this order, but the dashboard owns its stable visual order.
  const cards = useMemo(() => [...(data?.cards ?? [])].sort((left, right) => left.city.displayOrder - right.city.displayOrder), [data])
  const marketCount = cards.reduce((total, card) => total + card.markets.length, 0)
  const metarCount = cards.reduce((total, card) => total + card.metarRows.length, 0)
  const errorCount = cards.reduce((total, card) => total + (card.errors.length ? 1 : 0), 0)
  const regionCounts = useMemo(() => Object.fromEntries(REGION_OPTIONS.map(({ key }) => [key, weatherCities.filter((city) => city.region === key).length])) as Record<WeatherCity['region'], number>, [])

  function toggleRegion(region: WeatherCity['region']) {
    setHiddenRegions((current) => current.includes(region) ? current.filter((item) => item !== region) : [...current, region])
  }

  return (
    <div className="min-h-[calc(100vh-112px)] bg-background">
      <div className="sticky top-0 z-30 border-b border-border bg-surface lg:top-12">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5 sm:px-5 lg:px-8">
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-foreground lg:hidden">天气市场</span>
          <StatusPill tone={error ? 'danger' : loading ? 'neutral' : 'ok'}>{error ? 'DATA ERROR' : loading ? 'SYNCING' : 'LIVE'}</StatusPill>
          <span className="hidden font-mono text-[13px] tabular-nums text-subtle-foreground sm:inline">更新 {formatGeneratedAt(data?.generatedAt)}</span>
          <span className="font-mono text-[13px] tabular-nums text-subtle-foreground">城市 <span className="text-muted-foreground">{cards.length || weatherCities.length}</span> · METAR <span className="text-muted-foreground">{metarCount}</span> · 档位 <span className="text-muted-foreground">{marketCount}</span>{errorCount ? <> · <span className="text-rose-600 dark:text-rose-400">异常 {errorCount}</span></> : null}</span>
          <div className="ml-auto flex items-center gap-1.5">
            <div className="flex items-center rounded-sm border border-border" role="group" aria-label="区域筛选">
              {REGION_OPTIONS.map((region) => {
                const hidden = hiddenRegions.includes(region.key)
                return <button key={region.key} type="button" onClick={() => toggleRegion(region.key)} aria-pressed={!hidden} className={`border-r border-border px-1.5 py-0.5 text-[13px] font-semibold last:border-r-0 ${hidden ? 'text-subtle-foreground line-through hover:bg-surface-muted' : 'text-foreground hover:bg-surface-muted'}`}>{region.label}<span className="ml-1 font-mono text-[11px] tabular-nums text-subtle-foreground">{regionCounts[region.key]}</span></button>
              })}
            </div>
            <button type="button" onClick={() => void refresh(true)} disabled={loading} className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2 py-0.5 text-[13px] font-medium text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-60"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} />刷新</button>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1600px] px-3 py-3 sm:px-5 lg:px-8">
        {error ? <ConsoleMessage tone="danger" text={<><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</>} /> : null}
        {!data && loading ? <ConsoleMessage text="正在加载天气市场…" /> : null}
        <div className="space-y-5">{REGION_OPTIONS.map((region) => {
          if (hiddenRegions.includes(region.key)) return null
          const regionCards = cards.filter((card) => card.city.region === region.key)
          return (
            <section key={region.key}>
              <SectionTitle title={`${region.label}洲 / 区域`} meta={`${regionCards.length || regionCounts[region.key]} 城`} />
              <div className="grid grid-cols-1 gap-2 xl:grid-cols-2 xl:gap-x-3">
                {regionCards.map((card) => <CityCard key={card.city.id} card={card} now={now} onOpenReports={() => setReportDialog({ card })} onOpenBacktest={hasWeatherBacktest(card.city.id) ? () => setBacktestCity(card.city) : undefined} />)}
              </div>
              {data && !regionCards.length ? <ConsoleMessage text="该区域暂无返回城市数据" /> : null}
            </section>
          )
        })}</div>
      </div>
      {reportDialog ? <AirportReportsDialog city={reportDialog.card.city} metarRows={reportDialog.card.metarRows} initialTab="metar" onClose={() => setReportDialog(null)} /> : null}
      {backtestCity ? <WeatherBacktestDialog city={backtestCity} onClose={() => setBacktestCity(null)} /> : null}
    </div>
  )
}
