'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BarChart3, RefreshCw } from 'lucide-react'

import { AirportReportsDialog } from './AirportReportsDialog'
import { WeatherBacktestDialog } from './WeatherBacktestDialog'
import { hasWeatherBacktest, type WeatherBacktestHighlight } from './backtest-studies'
import { weatherCities, type WeatherCity } from './cities'
import { ConsoleMessage, SectionTitle, StatusPill, TableHeader, TableRow } from './weather-ui'
import { useIntervalClock } from './use-interval-clock'
import { beijingClock, countdownState, formatCountdown, parseLocalClock } from './weather-clock'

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

/**
 * 亚/欧/美筛选是浏览偏好而非数据，刷新后应当保留。键名带版本号，将来改变存储结构
 * 时可以安全地换键而不去解析旧格式。
 */
const HIDDEN_REGIONS_STORAGE_KEY = 'weather-dashboard.hidden-regions.v1'

function isRegion(value: unknown): value is WeatherCity['region'] {
  return value === 'asia' || value === 'europe' || value === 'america'
}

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

/** 档位 label（如 16°C、100-101°F 或 16°C or above）里已含温度，抽出数字列做纵向对齐。 */
function labelTemperature(label: string) {
  const match = /-?\d+(?:\.\d+)?\s*°[CF]/.exec(label)
  if (!match) return label
  // 美国档位是华氏区间（100-101°F），匹配到的前导连字符是区间分隔符而不是负号，去掉它；
  // 真正的负温度（-1°F or below）前面不是数字，负号保留。
  const isRangeSeparator = match.index > 0 && /\d/.test(label[match.index - 1])
  return isRangeSeparator ? match[0].slice(1) : match[0]
}

/**
 * 卡片档位按 YES 显示价降序排列，第一条就是「最新高档位」。
 * 这里把它的显示价换成整数 ¢（与 Gamma 的 outcomePrices 口径一致），供回测抽屉带入热力图。
 */
function topTierPriceCents(card: WeatherCard) {
  const price = card.markets[0]?.yesPrice
  return price == null ? null : Math.round(price * 100)
}

function summarizeMetar(rows: MetarRow[]) {
  const high = rows.reduce<MetarRow | undefined>((current, row) => row.tempC != null && (current?.tempC == null || row.tempC > current.tempC) ? row : current, undefined)
  return { high }
}

/**
 * 距最佳回测时间的倒计时。最佳回测时间就是该城市全样本累计代理收益最高的
 * checkpoint（城市当地钟点），每天重复一次，因此这里读的是「下一个同钟点瞬间」。
 *
 * 渲染成本：只有进入 checkpoint 前 15 分钟的卡片才挂载秒级时钟（重渲染），
 * 其余卡片跟随仪表盘每分钟一跳的 minuteTick。
 *
 * 负数前缀是美国城市之外的展示约定（产品要求）；美国城市只显示剩余时长，
 * 无论哪种写法都保留屏幕阅读器可读的完整语义。
 */
function CountdownBadge({ checkpointLocal, timezone, country, minuteTick }: { checkpointLocal: string; timezone: string; country: string; minuteTick: Date }) {
  const initial = useMemo(() => countdownState(checkpointLocal, timezone, minuteTick), [checkpointLocal, timezone, minuteTick])
  if (!initial) return null
  return initial.imminent && initial.targetsToday
    ? <ImminentCountdown checkpointLocal={checkpointLocal} timezone={timezone} country={country} />
    : <CountdownText checkpointLocal={checkpointLocal} timezone={timezone} country={country} tick={minuteTick} fallback={initial} />
}

function ImminentCountdown({ checkpointLocal, timezone, country }: { checkpointLocal: string; timezone: string; country: string }) {
  const tick = useIntervalClock(1_000)
  return <CountdownText checkpointLocal={checkpointLocal} timezone={timezone} country={country} tick={tick} fallback={null} />
}

function CountdownText({ checkpointLocal, timezone, country, tick, fallback }: { checkpointLocal: string; timezone: string; country: string; tick: Date; fallback: ReturnType<typeof countdownState> }) {
  const countdown = countdownState(checkpointLocal, timezone, tick) ?? fallback
  if (!countdown) return null
  // 产品约定：美国城市的卡片不带负号，其余城市保留「还有个把小时」的负向读法。
  const withSign = country !== '美国'
  // 不做 hover 提示，但要给屏幕阅读器留完整语义（aria-label 不产生悬浮提示）。
  const accessibleLabel = countdown.passedToday
    ? `距当地最佳回测 checkpoint 已过，距下一次还有 ${formatCountdown(countdown.remainingMs)}`
    : `距当地最佳回测 checkpoint 还有 ${formatCountdown(countdown.remainingMs)}`
  // 颜色只承担「临近 / 已过 / 常规」三档语义，避免同一行出现多种重色。
  const tone = countdown.imminent
    ? 'font-semibold text-amber-700 dark:text-amber-400'
    : countdown.passedToday
      ? 'text-subtle-foreground'
      : 'text-muted-foreground'

  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span className="font-sans text-subtle-foreground">标准</span>
      <span role="timer" aria-live="off" aria-label={accessibleLabel} className={`font-mono tabular-nums ${tone}`}>
        {countdown.passedToday ? '今日已过' : `${withSign ? '-' : ''}${formatCountdown(countdown.remainingMs)}`}
      </span>
      {countdown.imminent ? <span className="ml-0.5 h-1.5 w-1.5 shrink-0 animate-pulse self-center rounded-full bg-amber-500" aria-hidden /> : null}
    </span>
  )
}

/**
 * 卡片表头里的回测摘要，按「标签 / 时间（当地钟点 + BJ 北京时间，括号内是当地时间相对北京的时差）/ 结果指标」
 * 三组排列：宽度够时是一行；不够时结果指标整组折到时间下方（悬挂缩进），指标之间用 · 分隔。
 * 倒计时是旁观信息而不是子操作，因此排在回测按钮之外：点它不会打开抽屉。
 */
function BacktestSummary({ backtest, beijingLabel, timezone, country, now, title, onOpen }: {
  backtest: WeatherBacktestHighlight
  beijingLabel: string | null
  timezone: string
  country: string
  now: Date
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
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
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
      <CountdownBadge checkpointLocal={backtest.checkpoint_local} timezone={timezone} country={country} minuteTick={now} />
    </span>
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
          <span title={`用户经验自评${city.experience.score == null ? '未评分' : ` ${city.experience.score} 分`}${city.experience.note ? `：${city.experience.note}` : ''}；不代表回测结果、交易信号或可实现收益。`} className={`whitespace-nowrap rounded-sm border px-1.5 py-px text-[12px] font-semibold ${city.experience.score == null ? 'border-border text-subtle-foreground' : 'border-violet-700/30 text-violet-700 dark:border-violet-400/30 dark:text-violet-300'}`}>自评 {city.experience.score == null ? '未评分' : `${city.experience.score} 分`}</span>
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
            {card.backtest && onOpenBacktest ? <BacktestSummary backtest={card.backtest} beijingLabel={beijingLabel} timezone={city.timezone} country={city.country} now={now} title={backtestTitle} onOpen={onOpenBacktest} /> : null}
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
  const [backtestDialog, setBacktestDialog] = useState<{ city: WeatherCity; topTierPriceCents: number | null } | null>(null)
  const refreshInFlightRef = useRef(false)
  // 首帧的 hiddenRegions 还是默认空值，此时写回会覆盖掉上次保存的筛选，因此第一次写入必须跳过。
  const regionsHydratedRef = useRef(false)

  // 读取必须发生在挂载之后：服务端渲染看不到 localStorage，若把它放进 useState 初始值，
  // 首帧的「全部显示」会和客户端恢复的筛选状态不一致，触发 hydration mismatch。
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(HIDDEN_REGIONS_STORAGE_KEY)
      if (stored) {
        const parsed: unknown = JSON.parse(stored)
        // 需要恢复的「隐藏区域」在语义上不可能为空列表，因此只接受非空结果。
        if (Array.isArray(parsed)) {
          const regions = parsed.filter(isRegion)
          if (regions.length) setHiddenRegions(regions)
        }
      }
    } catch {
      // localStorage 不可用（如隐私模式）或内容损坏时静默退回默认值。
    } finally {
      regionsHydratedRef.current = true
    }
  }, [])

  useEffect(() => {
    if (!regionsHydratedRef.current) return
    try {
      if (hiddenRegions.length) window.localStorage.setItem(HIDDEN_REGIONS_STORAGE_KEY, JSON.stringify(hiddenRegions))
      else window.localStorage.removeItem(HIDDEN_REGIONS_STORAGE_KEY)
    } catch {
      // 写入失败不影响筛选本身。
    }
  }, [hiddenRegions])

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
                {regionCards.map((card) => <CityCard key={card.city.id} card={card} now={now} onOpenReports={() => setReportDialog({ card })} onOpenBacktest={hasWeatherBacktest(card.city.id) ? () => setBacktestDialog({ city: card.city, topTierPriceCents: topTierPriceCents(card) }) : undefined} />)}
              </div>
              {data && !regionCards.length ? <ConsoleMessage text="该区域暂无返回城市数据" /> : null}
            </section>
          )
        })}</div>
      </div>
      {reportDialog ? <AirportReportsDialog city={reportDialog.card.city} metarRows={reportDialog.card.metarRows} initialTab="metar" onClose={() => setReportDialog(null)} /> : null}
      {backtestDialog ? <WeatherBacktestDialog city={backtestDialog.city} topTierPriceCents={backtestDialog.topTierPriceCents} onClose={() => setBacktestDialog(null)} /> : null}
    </div>
  )
}
