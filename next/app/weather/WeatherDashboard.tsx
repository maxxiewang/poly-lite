'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BarChart3, LineChart, RefreshCw } from 'lucide-react'

import { AirportReportsDialog } from './AirportReportsDialog'
import { tafMaximumLocalLabel, type TafSummary } from './taf'
import { WeatherBacktestDialog } from './WeatherBacktestDialog'
import { WeatherNwpDialog } from './WeatherNwpDialog'
import { NwpOpinionDialog, NwpOpinionStatus } from './NwpOpinionWatch'
import { NwpModelPeakStatus } from './NwpModelPeakStatus'
import type { NwpCityOverview, NwpModelPeaks } from './nwp-opinion-types'
import { hasWeatherBacktest, type WeatherBacktestHighlight } from './backtest-studies'
import { weatherCities, type WeatherCity } from './cities'
import { ConsoleMessage, SectionTitle, StatusPill, TableHeader, TableRow } from './weather-ui'
import { useIntervalClock } from './use-interval-clock'
import { beijingClock, checkpointRelativeState, formatPreciseCountdown, parseLocalClock } from './weather-clock'
import { formatMetarTemperature, metarTemperatureSourceLabel, type MetarRow } from './metar-temperature'

type Market = { id: string; label: string; yesPrice: number | null; noPrice: number | null; volume: number | null; liquidity: number | null; acceptingOrders: boolean; updatedAt: string | null }
type WeatherCard = { city: WeatherCity; date: string; eventHref: string; eventTitle: string | null; metarRows: MetarRow[]; taf?: TafSummary; markets: Market[]; errors: string[]; backtest: WeatherBacktestHighlight | null }
type DashboardResponse = { success: boolean; generatedAt: string; cards: WeatherCard[] }
type TafFallbackResponse = { success: boolean; summaries?: Record<string, TafSummary> }

const REGION_OPTIONS: Array<{ key: WeatherCity['region']; label: string }> = [
  { key: 'asia', label: '亚' },
  { key: 'europe', label: '欧' },
  { key: 'america', label: '美' },
]

const SCORE_FILTER_OPTIONS = [5, 4, 3] as const
type ScoreFilter = (typeof SCORE_FILTER_OPTIONS)[number] | 'all' | null

/** 未指定单项时，仪表盘默认展示用户评分为 5、4、3 分；all 则展示全量城市。 */
function matchesScoreFilter(score: number | null, filter: ScoreFilter) {
  if (filter === 'all') return true
  return filter == null ? score === 5 || score === 4 || score === 3 : score === filter
}

const TIER_COLUMNS = 'grid-cols-[minmax(0,1fr)_58px_58px] sm:grid-cols-[minmax(0,1fr)_64px_58px_58px]'

/**
 * 亚/欧/美筛选是浏览偏好而非数据，刷新后应当保留。键名带版本号，将来改变存储结构
 * 时可以安全地换键而不去解析旧格式。
 */
const HIDDEN_REGIONS_STORAGE_KEY = 'weather-dashboard.hidden-regions.v1'
const NWP_SEEN_STORAGE_KEY = 'weather-dashboard.nwp-opinion-seen.v1'

function latestNwpChange(overview: NwpCityOverview | undefined) {
  if (overview?.status !== 'available' || !overview.sources) return null
  const latest = [overview.sources.qweather, overview.sources.tomorrow]
    .flatMap((source) => source.notableChanges.map((change) => change.capturedAtUtc))
    .sort().at(-1)
  return latest ?? null
}

function isRegion(value: unknown): value is WeatherCity['region'] {
  return value === 'asia' || value === 'europe' || value === 'america'
}

function formatPrice(value: number | null) {
  return value == null ? '--' : `${Math.round(value * 100)}¢`
}

function formatTemperature(value: number | null) {
  return formatMetarTemperature(value)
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
 * 最佳回测 checkpoint 前后各三小时的秒级计时。正号表示该时点已经过去，
 * 不把今天已过的 checkpoint 改写成明天的倒计时。
 */
function CheckpointTimer({ checkpointLocal, timezone, minuteTick }: { checkpointLocal: string; timezone: string; minuteTick: Date }) {
  const initial = useMemo(() => checkpointRelativeState(checkpointLocal, timezone, minuteTick), [checkpointLocal, timezone, minuteTick])
  if (!initial?.withinWindow) return null
  return <LiveCheckpointTimer checkpointLocal={checkpointLocal} timezone={timezone} />
}

function LiveCheckpointTimer({ checkpointLocal, timezone }: { checkpointLocal: string; timezone: string }) {
  const tick = useIntervalClock(1_000)
  return <CheckpointTimerText checkpointLocal={checkpointLocal} timezone={timezone} tick={tick} />
}

function CheckpointTimerText({ checkpointLocal, timezone, tick }: { checkpointLocal: string; timezone: string; tick: Date }) {
  const relative = checkpointRelativeState(checkpointLocal, timezone, tick)
  if (!relative?.withinWindow) return null
  const isUpcoming = relative.differenceMs > 0
  const isCurrent = relative.differenceMs === 0
  const accessibleLabel = isCurrent
    ? '现在正处于当地最佳回测 checkpoint'
    : isUpcoming
      ? `距当地最佳回测 checkpoint 还有 ${formatPreciseCountdown(relative.differenceMs)}`
      : `当地最佳回测 checkpoint 已过 ${formatPreciseCountdown(relative.differenceMs)}`
  const tone = isUpcoming
    ? 'font-semibold text-amber-700 dark:text-amber-400'
    : 'text-subtle-foreground'

  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span className="font-sans text-subtle-foreground">最佳</span>
      <span role="timer" aria-live="off" aria-label={accessibleLabel} className={`font-mono tabular-nums ${tone}`}>
        {isCurrent ? '此刻' : `${isUpcoming ? '−' : '+'}${formatPreciseCountdown(relative.differenceMs)}`}
      </span>
      {isUpcoming && Math.abs(relative.differenceMs) <= 15 * 60_000 ? <span className="ml-0.5 h-1.5 w-1.5 shrink-0 animate-pulse self-center rounded-full bg-amber-500" aria-hidden /> : null}
    </span>
  )
}

/** 回测摘要固定为一行；窄屏可横向滚动查看完整内容。 */
function BacktestSummary({ backtest, beijingLabel, timezone, now, title, onOpen }: {
  backtest: WeatherBacktestHighlight
  beijingLabel: string | null
  timezone: string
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
    <div className="flex items-baseline gap-4 overflow-x-auto whitespace-nowrap">
      <button type="button" onClick={onOpen} title={title} className="inline-flex shrink-0 items-baseline gap-3 rounded-none border-0 bg-transparent p-0 text-left font-mono text-[13px] tabular-nums text-subtle-foreground hover:text-teal-700 dark:hover:text-teal-400">
        <span className="font-sans text-muted-foreground">回测</span>
        <span>{backtest.checkpoint_local}{beijingLabel ? ` ${beijingLabel}` : ''}</span>
        <span>阈值 ≥{backtest.threshold_cents}¢</span>
        <span>命中 {hitRate}</span>
        <span>代理 <span className={pnlTone}>{formatBacktestPnl(backtest.total_stake_proxy_pnl_usd)}</span></span>
      </button>
      <span className="ml-auto shrink-0"><CheckpointTimer checkpointLocal={backtest.checkpoint_local} timezone={timezone} minuteTick={now} /></span>
    </div>
  )
}

function CityCard({ card, now, nwpOverview, nwpUnread, nwpLoadFailed, modelPeaks, modelPeaksFailed, onOpenOpinion, onOpenReports, onOpenBacktest, onOpenNwp }: { card: WeatherCard; now: Date; nwpOverview: NwpCityOverview | null; nwpUnread: boolean; nwpLoadFailed: boolean; modelPeaks: NwpModelPeaks | null; modelPeaksFailed: boolean; onOpenOpinion: () => void; onOpenReports: (tab?: 'metar' | 'taf') => void; onOpenBacktest?: () => void; onOpenNwp: () => void }) {
  const { city } = card
  const metar = summarizeMetar(card.metarRows)
  const highTemperature = formatTemperature(metar.high?.tempC ?? null)
  const tafMaxima = card.taf?.status === 'available' ? card.taf.maxima : []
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
      <header className="border-b border-border-muted">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <a href={card.eventHref} target="_blank" rel="noreferrer" className="text-base font-semibold tracking-[-0.01em] text-foreground hover:text-teal-700 dark:hover:text-teal-400">{city.nameCn}</a>
            <span className="font-mono text-[15px] text-muted-foreground">{city.airportCode}</span>
            <span title={`用户经验评分${city.experience.score == null ? '未评分' : ` ${city.experience.score} 分`}${city.experience.note ? `：${city.experience.note}` : ''}；评分依据历史向上率积分分档，备注保留原始经验；不代表交易信号或可实现收益。`} className={`whitespace-nowrap rounded-sm border px-1.5 py-px text-[12px] font-semibold ${city.experience.score == null ? 'border-border text-subtle-foreground' : 'border-violet-700/30 text-violet-700 dark:border-violet-400/30 dark:text-violet-300'}`}>{city.experience.score == null ? '未评分' : `${city.experience.score} 分`}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={onOpenNwp} className="inline-flex items-center gap-1 rounded-sm border border-sky-700/30 px-1.5 py-0.5 text-[13px] font-semibold text-sky-700 hover:bg-sky-50 dark:border-sky-400/30 dark:text-sky-400 dark:hover:bg-sky-400/10" title="查看机场实况与逐小时模型温度"><LineChart size={12} />曲线</button>
          {onOpenBacktest ? <button type="button" onClick={onOpenBacktest} className="inline-flex items-center gap-1 rounded-sm border border-teal-700/30 px-1.5 py-0.5 text-[13px] font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-400/30 dark:text-teal-400 dark:hover:bg-teal-400/10" title="查看该城市全量已结算市场日的历史回测"><BarChart3 size={12} />回测</button> : null}
          </div>
          <div className="col-span-2 mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-border-muted pt-1.5 text-[13px] text-muted-foreground">
            <span className="whitespace-nowrap font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-400">{formatLocalTime(city, now)}</span>
            <span className="whitespace-nowrap font-mono font-semibold tabular-nums text-subtle-foreground" title="METAR 标称发布时间（每小时 UTC 分钟）；实际到报时间以报文记录为准">报时 {formatMetarReportSchedule(city)}</span>
            <span className="whitespace-nowrap">当日高点 <span title={metarTemperatureSourceLabel(metar.high?.tempCSource)} className="font-mono font-semibold tabular-nums text-foreground">{highTemperature}</span> <span className="font-mono tabular-nums text-subtle-foreground">{metar.high?.observedAtLocal.slice(11) ?? '--'}</span> · <button type="button" onClick={() => onOpenReports('metar')} className="cursor-pointer rounded-none border-0 bg-transparent p-0 text-[13px] text-muted-foreground hover:text-foreground" title="查看当天 METAR 原报文与中文解读，可在抽屉内切换到 TAF">记录 <span className="font-mono font-semibold tabular-nums text-foreground">{card.metarRows.length}</span></button></span>
            {tafMaxima.length > 0 ? <button type="button" onClick={() => onOpenReports('taf')} className="inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 border-0 bg-transparent p-0 text-left text-[13px] text-muted-foreground hover:text-foreground" title={`机场 TAF 预报，非实测高点；时间为城市当地时间（${city.timezone}）。${card.taf?.issueTimeUtc ? `发布于 ${formatLocalTime(city, new Date(card.taf.issueTimeUtc))}。` : ''}点击查看原报文。`}>
              <span className="whitespace-nowrap">TAF 预报最高</span>
              {tafMaxima.map((maximum) => <span key={maximum.token} className="whitespace-nowrap"><span className="font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-400">{formatTemperature(maximum.tempC)}</span> <span className="font-mono tabular-nums text-subtle-foreground">{tafMaximumLocalLabel(maximum, city.timezone)}</span></span>)}
              {card.taf?.staleFallback ? <span className="whitespace-nowrap text-[12px] text-amber-700 dark:text-amber-400" title={card.taf.checkedAtUtc ? `上次成功采集：${formatLocalTime(city, new Date(card.taf.checkedAtUtc))}` : undefined}>旧缓存{card.taf.refreshError ? ' · 更新失败' : ''}</span> : null}
            </button> : null}
          </div>
        </div>
      </header>

      {(city.experience.score ?? -1) >= 3 ? <NwpOpinionStatus city={city} date={card.date} now={now} overview={nwpOverview} unread={nwpUnread} loadFailed={nwpLoadFailed} onOpen={onOpenOpinion} /> : null}

      <NwpModelPeakStatus cityName={city.nameCn} date={card.date} summary={modelPeaks} loadFailed={modelPeaksFailed} onOpen={onOpenNwp} />

      {card.errors.length ? <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[13px] leading-5 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{card.errors.join('；')}</div> : null}

      <section>
        {card.backtest && onOpenBacktest ? <div className="border-b border-border-muted bg-surface-muted px-3 py-2"><BacktestSummary backtest={card.backtest} beijingLabel={beijingLabel} timezone={city.timezone} now={now} title={backtestTitle} onOpen={onOpenBacktest} /></div> : null}
        <TableHeader className={`${TIER_COLUMNS} py-1`}>
          <span>档位</span>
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
  const [scoreFilter, setScoreFilter] = useState<ScoreFilter>(null)
  const [reportDialog, setReportDialog] = useState<{ card: WeatherCard; tab: 'metar' | 'taf' } | null>(null)
  const [backtestDialog, setBacktestDialog] = useState<{ city: WeatherCity; topTierPriceCents: number | null } | null>(null)
  const [nwpDialog, setNwpDialog] = useState<{ card: WeatherCard } | null>(null)
  const [opinionDialog, setOpinionDialog] = useState<{ card: WeatherCard } | null>(null)
  const [nwpOverviews, setNwpOverviews] = useState<Record<number, NwpCityOverview>>({})
  const [nwpOverviewError, setNwpOverviewError] = useState(false)
  const [modelPeaks, setModelPeaks] = useState<Record<number, NwpModelPeaks>>({})
  const [modelPeaksFailed, setModelPeaksFailed] = useState<Record<number, boolean>>({})
  const modelCityIds = weatherCities.filter((city) => matchesScoreFilter(city.experience.score, scoreFilter) && !hiddenRegions.includes(city.region)).map((city) => city.id).join(',')
  const [nwpSeen, setNwpSeen] = useState<Record<string, string>>({})
  const [tafFallbacks, setTafFallbacks] = useState<Record<string, TafSummary>>({})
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

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(NWP_SEEN_STORAGE_KEY)
      if (stored) {
        const parsed: unknown = JSON.parse(stored)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setNwpSeen(Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')))
        }
      }
    } catch {
      // A damaged browser preference must not hide fresh observations.
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let inFlight = false
    const load = async () => {
      if (inFlight) return
      inFlight = true
      try {
        const response = await fetch('/api/weather-dashboard/nwp/opinions?overview=1', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('预报摘要读取失败')
        const payload = await response.json() as { cities: NwpCityOverview[] }
        if (!Array.isArray(payload.cities)) throw new Error('预报摘要格式无效')
        if (!controller.signal.aborted) {
          setNwpOverviews(Object.fromEntries(payload.cities.map((item) => [item.cityId, item])))
          setNwpOverviewError(false)
        }
      } catch {
        if (!controller.signal.aborted) setNwpOverviewError(true)
      } finally {
        inFlight = false
      }
    }
    void load()
    const interval = window.setInterval(() => { if (!document.hidden) void load() }, 60_000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [])

  useEffect(() => {
    const ids = modelCityIds.split(',').filter(Boolean).map(Number)
    if (!ids.length) return
    const controller = new AbortController()
    let inFlight = false
    const load = async () => {
      if (inFlight) return
      inFlight = true
      let next = 0
      const worker = async () => {
        while (next < ids.length && !controller.signal.aborted) {
          const cityId = ids[next++]
          try {
            const response = await fetch(`/api/weather-dashboard/nwp/model-peaks?cityId=${cityId}`, { cache: 'no-store', signal: controller.signal })
            const payload = await response.json() as NwpModelPeaks & { success?: boolean }
            if (!response.ok || !payload.success || payload.cityId !== cityId || !payload.sources?.ecmwf_ifs || !payload.sources?.dwd_icon) throw new Error('模型摘要读取失败')
            if (!controller.signal.aborted) {
              setModelPeaks((current) => ({ ...current, [cityId]: payload }))
              setModelPeaksFailed((current) => ({ ...current, [cityId]: false }))
            }
          } catch {
            if (!controller.signal.aborted) setModelPeaksFailed((current) => ({ ...current, [cityId]: true }))
          }
        }
      }
      try { await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker)) }
      finally { inFlight = false }
    }
    void load()
    const interval = window.setInterval(() => { if (!document.hidden) void load() }, 60_000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [modelCityIds])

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
    const ids = data?.cards.map((card) => card.city.id) ?? []
    if (!ids.length) return
    const controller = new AbortController()
    setTafFallbacks({})
    void (async () => {
      try {
        const response = await fetch(`/api/weather-dashboard/taf?cityIds=${ids.join(',')}`, { cache: 'no-store', signal: controller.signal })
        const payload = await response.json() as TafFallbackResponse
        if (!response.ok || !payload.success || !payload.summaries) throw new Error('TAF 获取失败')
        if (!controller.signal.aborted) setTafFallbacks(payload.summaries)
      } catch {
        // The dashboard retains the archive status when the optional live lookup fails.
      }
    })()
    return () => controller.abort()
  }, [data])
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

  // Rank cards by score within each region; keep the configured order for ties.
  const cards = useMemo(() => (data?.cards ?? []).map((card) => ({ ...card, taf: tafFallbacks[card.city.id] ?? card.taf })).sort((left, right) => (right.city.experience.score ?? -1) - (left.city.experience.score ?? -1) || left.city.displayOrder - right.city.displayOrder), [data, tafFallbacks])
  const visibleCards = useMemo(() => cards.filter((card) => matchesScoreFilter(card.city.experience.score, scoreFilter)), [cards, scoreFilter])
  const marketCount = visibleCards.reduce((total, card) => total + card.markets.length, 0)
  const metarCount = visibleCards.reduce((total, card) => total + card.metarRows.length, 0)
  const errorCount = visibleCards.reduce((total, card) => total + (card.errors.length ? 1 : 0), 0)
  const regionCounts = useMemo(() => Object.fromEntries(REGION_OPTIONS.map(({ key }) => [key, weatherCities.filter((city) => city.region === key).length])) as Record<WeatherCity['region'], number>, [])
  const filteredRegionCounts = useMemo(() => Object.fromEntries(REGION_OPTIONS.map(({ key }) => [key, weatherCities.filter((city) => city.region === key && matchesScoreFilter(city.experience.score, scoreFilter)).length])) as Record<WeatherCity['region'], number>, [scoreFilter])
  const filteredCityCount = useMemo(() => weatherCities.filter((city) => matchesScoreFilter(city.experience.score, scoreFilter)).length, [scoreFilter])
  const nwpUnread = (card: WeatherCard) => {
    const overview = nwpOverviews[card.city.id]
    const change = overview?.date === card.date ? latestNwpChange(overview) : null
    return Boolean(change && change > (nwpSeen[`${card.city.id}:${card.date}`] ?? ''))
  }
  const nwpUnreadCount = visibleCards.filter(nwpUnread).length

  function markNwpSeen(card: WeatherCard) {
    const change = latestNwpChange(nwpOverviews[card.city.id])
    if (!change) return
    const next = { ...nwpSeen, [`${card.city.id}:${card.date}`]: change }
    setNwpSeen(next)
    try { window.localStorage.setItem(NWP_SEEN_STORAGE_KEY, JSON.stringify(next)) } catch { /* Display state still updates. */ }
  }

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
          <span className="font-mono text-[13px] tabular-nums text-subtle-foreground">城市 <span className="text-muted-foreground">{visibleCards.length || filteredCityCount}</span> · METAR <span className="text-muted-foreground">{metarCount}</span> · 档位 <span className="text-muted-foreground">{marketCount}</span>{nwpUnreadCount ? <> · <span className="text-amber-700 dark:text-amber-400">预报新变化 {nwpUnreadCount}</span></> : null}{errorCount ? <> · <span className="text-rose-600 dark:text-rose-400">异常 {errorCount}</span></> : null}</span>
          <div className="ml-auto flex items-center gap-1.5">
            <div className="flex items-center rounded-sm border border-border" role="group" aria-label="评分筛选；默认显示 5、4、3 分">
              <button type="button" onClick={() => setScoreFilter('all')} aria-pressed={scoreFilter === 'all'} className={`border-r border-border px-1.5 py-0.5 text-[13px] font-semibold ${scoreFilter === 'all' ? 'bg-violet-700 text-white dark:bg-violet-500 dark:text-slate-950' : 'text-subtle-foreground hover:bg-surface-muted hover:text-foreground'}`} title="显示所有评分城市">全部</button>
              {SCORE_FILTER_OPTIONS.map((score) => {
                const active = scoreFilter === score
                return <button key={score} type="button" onClick={() => setScoreFilter((current) => current === score ? null : score)} aria-pressed={active} className={`border-r border-border px-1.5 py-0.5 text-[13px] font-semibold last:border-r-0 ${active ? 'bg-violet-700 text-white dark:bg-violet-500 dark:text-slate-950' : 'text-subtle-foreground hover:bg-surface-muted hover:text-foreground'}`} title={active ? `取消仅显示 ${score} 分` : `仅显示 ${score} 分`}>{score} 分</button>
              })}
            </div>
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
          const regionCards = visibleCards.filter((card) => card.city.region === region.key)
          if (!regionCards.length && !filteredRegionCounts[region.key]) return null
          return (
            <section key={region.key}>
              <SectionTitle title={`${region.label}洲 / 区域`} meta={`${regionCards.length || filteredRegionCounts[region.key]} 城`} />
              <div className="grid grid-cols-1 gap-2 xl:grid-cols-2 xl:gap-x-3">
                {regionCards.map((card) => <CityCard key={card.city.id} card={card} now={now} nwpOverview={nwpOverviews[card.city.id] ?? null} nwpUnread={nwpUnread(card)} nwpLoadFailed={nwpOverviewError} modelPeaks={modelPeaks[card.city.id] ?? null} modelPeaksFailed={modelPeaksFailed[card.city.id] ?? false} onOpenOpinion={() => setOpinionDialog({ card })} onOpenReports={(tab = 'metar') => setReportDialog({ card, tab })} onOpenNwp={() => setNwpDialog({ card })} onOpenBacktest={hasWeatherBacktest(card.city.id) ? () => setBacktestDialog({ city: card.city, topTierPriceCents: topTierPriceCents(card) }) : undefined} />)}
              </div>
              {data && !regionCards.length ? <ConsoleMessage text="该区域暂无返回城市数据" /> : null}
            </section>
          )
        })}</div>
      </div>
      {reportDialog ? <AirportReportsDialog city={reportDialog.card.city} metarRows={reportDialog.card.metarRows} initialTab={reportDialog.tab} onClose={() => setReportDialog(null)} /> : null}
      {backtestDialog ? <WeatherBacktestDialog city={backtestDialog.city} topTierPriceCents={backtestDialog.topTierPriceCents} onClose={() => setBacktestDialog(null)} /> : null}
      {nwpDialog ? <WeatherNwpDialog key={`${nwpDialog.card.city.id}-${nwpDialog.card.date}`} card={nwpDialog.card} onClose={() => setNwpDialog(null)} /> : null}
      {opinionDialog ? <NwpOpinionDialog key={`${opinionDialog.card.city.id}-${opinionDialog.card.date}`} city={opinionDialog.card.city} date={opinionDialog.card.date} unread={nwpUnread(opinionDialog.card)} onMarkSeen={() => markNwpSeen(opinionDialog.card)} onOpenCurve={() => { setOpinionDialog(null); setNwpDialog(opinionDialog) }} onClose={() => setOpinionDialog(null)} /> : null}
    </div>
  )
}
