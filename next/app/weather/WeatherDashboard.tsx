'use client'

import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MobileBrand } from '@/components/mobile/MobileBrand'
import { defaultWeatherCities } from '@/app/weather/default-cities'
import { cities as entryCities } from '@/weather-entry/cities'
import type { DashboardData as EntryDashboardData } from '@/weather-entry/status-types'
import dynamic from 'next/dynamic'
import { AnalystComparison, useCityDsh } from './AnalystComparison'
import { AlertTriangle, BarChart3, LineChart, RefreshCw } from 'lucide-react'

import { tafMaximumLocalLabel, type TafSummary } from './taf'
import { NwpOpinionDialog, NwpOpinionStatus } from './NwpOpinionWatch'
import type { NwpCityOverview } from './nwp-opinion-types'
import { hasWeatherBacktest } from './backtest-studies'
import { weatherCities, type WeatherCity } from './cities'
import { ConsoleMessage, StatusPill, TableHeader, TableRow } from './weather-ui'
import { formatMetarTemperature, highestMetarReport, metarTemperatureSourceLabel, type MetarRow } from './metar-temperature'
import { CompactSignalStatus } from '../weather-entry/SignalStatus'

const WeatherBacktestDialog = dynamic(() => import('./WeatherBacktestDialog').then((module) => module.WeatherBacktestDialog))

const WeatherNwpDialog = dynamic(() => import('./WeatherNwpDialog').then((module) => module.WeatherNwpDialog))

const AirportReportsDialog = dynamic(() => import('./AirportReportsDialog').then((module) => module.AirportReportsDialog))

type Market = { id: string; label: string; yesPrice: number | null; noPrice: number | null; volume: number | null; liquidity: number | null; acceptingOrders: boolean; updatedAt: string | null }
type WeatherCard = { city: WeatherCity; date: string; eventHref: string; eventTitle: string | null; metarRows: MetarRow[]; taf?: TafSummary; markets: Market[]; allMarkets?: Market[]; errors: string[] }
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

const TIER_COLUMNS = 'grid-cols-[minmax(0,1fr)_58px_58px]'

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
  return formatMetarTemperature(value)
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

function formatGeneratedAt(iso: string | undefined) {
  if (!iso) return '--'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '--'
  return date.toLocaleTimeString('zh-CN', { hour12: false })
}

/**
 * 卡片档位按 YES 显示价降序排列，第一条就是「最新高档位」。
 * 这里把它的显示价换成整数 ¢（与 Gamma 的 outcomePrices 口径一致），供回测抽屉带入热力图。
 */
function topTierPriceCents(card: WeatherCard) {
  const price = card.markets[0]?.yesPrice
  return price == null ? null : Math.round(price * 100)
}

function CityCard({ card, now, nwpOverview, nwpLoadFailed, entryData, entryUnavailable, onOpenOpinion, onOpenReports, onOpenBacktest, onOpenNwp }: {
  card: WeatherCard; now: Date; nwpOverview: NwpCityOverview | null; nwpLoadFailed: boolean;
  entryData: EntryDashboardData | null; entryUnavailable: boolean;
  onOpenOpinion: () => void; onOpenReports: (tab?: 'metar' | 'taf') => void; onOpenBacktest?: () => void; onOpenNwp: () => void;
}) {
  const { city } = card
  const watchesEntry = entryCities.some(item => item.id === city.id)
  const dsh = useCityDsh(city.id, card.date, watchesEntry)
  const entryKey = `${city.id}:${card.date}`
  const high = highestMetarReport(card.metarRows)
  const latestReport = card.metarRows[0]
  const highTemperature = formatTemperature(high?.tempC ?? null)
  const tafMaxima = card.taf?.status === 'available' ? card.taf.maxima : []
  // TAF 与两家 NWP 预报合并为同一行；TAF 点击打开报文，其余打开预报观察。
  const tafForecast = tafMaxima.length > 0 ? <button type="button" onClick={() => onOpenReports('taf')} className="inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 border-0 bg-transparent p-0 text-left text-muted-foreground hover:text-foreground" title={`机场 TAF 预报，非实测高点；时间为城市当地时间（${city.timezone}）。${card.taf?.issueTimeUtc ? `发布于 ${formatLocalTime(city, new Date(card.taf.issueTimeUtc))}。` : ''}点击查看原报文。`}>
    <span className="whitespace-nowrap">TAF 预报最高</span>
    {tafMaxima.map((maximum) => <span key={maximum.token} className="whitespace-nowrap"><span className="font-mono tabular-nums">{formatTemperature(maximum.tempC)}</span> <span className="font-mono font-semibold tabular-nums text-foreground">{tafMaximumLocalLabel(maximum, city.timezone)}</span></span>)}
    {card.taf?.staleFallback ? <span className="whitespace-nowrap text-amber-700 dark:text-amber-400" title={card.taf.checkedAtUtc ? `上次成功采集：${formatLocalTime(city, new Date(card.taf.checkedAtUtc))}` : undefined}>旧缓存{card.taf.refreshError ? ' · 更新失败' : ''}</span> : null}
  </button> : null
  const forecastRow = defaultWeatherCities.some(item => item.id === city.id)
    ? <NwpOpinionStatus city={city} date={card.date} now={now} overview={nwpOverview} loadFailed={nwpLoadFailed} onOpen={onOpenOpinion} leading={tafForecast} />
    : tafForecast ? <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border-muted bg-surface-muted px-3 py-1.5 text-[12px]">{tafForecast}</div> : null
  return (
    <article className={`border border-border bg-surface ${card.errors.length ? 'border-amber-300 dark:border-amber-500/40' : ''}`}>
      <header className="border-b border-border-muted">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <a href={card.eventHref} target="_blank" rel="noreferrer" className="city-name text-base font-semibold tracking-[-0.01em] text-foreground hover:text-teal-700 dark:hover:text-teal-400">{city.nameCn}</a>
            <span className="font-mono text-[15px] text-muted-foreground">{city.airportCode}</span>
            <span title={`用户经验评分${city.experience.score == null ? '未评分' : ` ${city.experience.score} 分`}${city.experience.note ? `：${city.experience.note}` : ''}；评分依据历史向上率积分分档，备注保留原始经验；不代表交易信号或可实现收益。`} className={`market-tag market-score whitespace-nowrap rounded-sm border px-1.5 py-px text-[12px] font-semibold ${city.experience.score == null ? 'border-border text-subtle-foreground' : 'border-violet-700/30 text-violet-700 dark:border-violet-400/30 dark:text-violet-300'}`}>{city.experience.score == null ? '未评分' : `${city.experience.score} 分`}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={onOpenNwp} className="city-tool inline-flex items-center gap-1 rounded-sm border border-sky-700/30 px-1.5 py-0.5 text-[13px] font-semibold text-sky-700 hover:bg-sky-50 dark:border-sky-400/30 dark:text-sky-400 dark:hover:bg-sky-400/10" title="查看机场实况与逐小时模型温度"><LineChart size={12} />曲线</button>
          {onOpenBacktest ? <button type="button" onClick={onOpenBacktest} className="city-tool inline-flex items-center gap-1 rounded-sm border border-teal-700/30 px-1.5 py-0.5 text-[13px] font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-400/30 dark:text-teal-400 dark:hover:bg-teal-400/10" title="查看该城市全量已结算市场日的历史回测"><BarChart3 size={12} />回测</button> : null}
          {watchesEntry && dsh.data?.record?.analysts.dsh.at(-1)?.trigger !== 'settlement' && (
            <button type="button" role="switch" aria-label={city.nameCn + ' 今日 DSH 分析'}
              aria-checked={!!dsh.data && !dsh.data.stopped} aria-busy={dsh.saving}
              disabled={!dsh.data || dsh.data.worker?.analysisEnabled === false || dsh.saving} onClick={dsh.toggle}
              title={!dsh.data ? '正在读取 DSH 状态' : dsh.data.worker?.analysisEnabled === false ? 'DSH 入场分析已全局关闭' : dsh.data.stopped ? '点击开启今日 DSH 分析' : '点击关闭今日 DSH 分析'}
              className="city-tool inline-flex items-center gap-1 rounded-sm border border-border px-1.5 py-0.5 text-[13px] font-semibold disabled:opacity-50">
              <span aria-hidden="true" className={`inline-flex h-3 w-5 shrink-0 items-center rounded-full p-0.5 ${dsh.data && !dsh.data.stopped ? 'bg-teal-600' : 'bg-slate-400'}`}>
                <span className={`h-2 w-2 rounded-full bg-white motion-safe:transition-transform ${dsh.data && !dsh.data.stopped ? 'translate-x-2' : ''}`} />
              </span>
              DSH
            </button>
          )}
          </div>
          <div className="col-span-2 mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-border-muted pt-1.5 text-[13px] text-muted-foreground">
            <span className="whitespace-nowrap font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-400">{formatLocalTime(city, now)}</span>
            <span className="whitespace-nowrap font-mono font-semibold tabular-nums text-subtle-foreground" title="METAR 标称发布时间（每小时 UTC 分钟）；实际到报时间以报文记录为准">报时 {formatMetarReportSchedule(city)}</span>
            <span className="whitespace-nowrap">最近实测 <span title={metarTemperatureSourceLabel(latestReport?.tempCSource)} className="font-mono font-semibold tabular-nums text-foreground">{formatTemperature(latestReport?.tempC ?? null)}</span> <span className="font-mono tabular-nums text-subtle-foreground">{latestReport?.observedAtLocal.slice(11) ?? '--'}</span></span>
            <span className="whitespace-nowrap">当日高点 <span title={metarTemperatureSourceLabel(high?.tempCSource)} className="font-mono font-semibold tabular-nums text-foreground">{highTemperature}</span> <span className="font-mono tabular-nums text-subtle-foreground">{high?.observedAtLocal.slice(11) ?? '--'}</span> · <button type="button" onClick={() => onOpenReports('metar')} className="cursor-pointer rounded-none border-0 bg-transparent p-0 text-[13px] text-muted-foreground hover:text-foreground" title="查看当天 METAR 原报文与中文解读，可在抽屉内切换到 TAF">记录 <span className="font-mono font-semibold tabular-nums text-foreground">{card.metarRows.length}</span></button></span>
          </div>
        </div>
      </header>
      {watchesEntry && <AnalystComparison data={dsh.data} error={dsh.error} timezone={city.timezone} />}

      {forecastRow}

      {watchesEntry && <CompactSignalStatus market={entryData?.status?.markets.find(market => market.key === entryKey) ?? null}
        signal={entryData?.mechanicalSignals?.[entryKey]} timezone={city.timezone}
        status={entryData?.status ?? null} unavailable={entryUnavailable} />}

      {card.errors.length ? <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[13px] leading-5 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{card.errors.join('；')}</div> : null}

      <section>
        <TableHeader className={`${TIER_COLUMNS} py-1`}>
          <span>档位</span>
          <span className="text-right">Yes</span>
          <span className="text-right">No</span>
        </TableHeader>
        {card.markets.map((market) => (
            <TableRow key={market.id} className={`${TIER_COLUMNS} py-1.5`}>
              <span className="truncate text-sm text-muted-foreground" title={market.label}>{market.label}</span>
              <span className="quote-yes text-right font-mono text-sm font-semibold tabular-nums text-teal-700 dark:text-teal-400" style={{ '--quote-width': market.yesPrice == null ? '0%' : `${market.yesPrice * 100}%` } as CSSProperties}>{formatPrice(market.yesPrice)}</span>
              <span className="quote-no text-right font-mono text-sm tabular-nums text-muted-foreground" style={{ '--quote-width': market.noPrice == null ? '0%' : `${market.noPrice * 100}%` } as CSSProperties}>{formatPrice(market.noPrice)}</span>
            </TableRow>
        ))}
        {!card.markets.length ? <ConsoleMessage text="当前没有可展示的活动档位" /> : null}
      </section>
    </article>
  )
}

export default function WeatherDashboard({ mobile = false }: { mobile?: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const cityList = expanded ? weatherCities : defaultWeatherCities
  const [data, setData] = useState<DashboardResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(() => new Date())
  const [hiddenRegions, setHiddenRegions] = useState<WeatherCity['region'][]>([])
  const [scoreFilter, setScoreFilter] = useState<ScoreFilter>('all')
  const [reportDialog, setReportDialog] = useState<{ card: WeatherCard; tab: 'metar' | 'taf' } | null>(null)
  const [backtestDialog, setBacktestDialog] = useState<{ city: WeatherCity; topTierPriceCents: number | null } | null>(null)
  const [nwpDialog, setNwpDialog] = useState<{ card: WeatherCard } | null>(null)
  const [opinionDialog, setOpinionDialog] = useState<{ card: WeatherCard } | null>(null)
  const [nwpOverviews, setNwpOverviews] = useState<Record<number, NwpCityOverview>>({})
  const [nwpOverviewError, setNwpOverviewError] = useState(false)
  const [entryData, setEntryData] = useState<EntryDashboardData | null>(null)
  const [entryError, setEntryError] = useState(false)
  const [tafFallbacks, setTafFallbacks] = useState<Record<string, TafSummary>>({})
  const refreshInFlightRef = useRef<AbortController | null>(null)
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

  const dashboardReady = data !== null
  useEffect(() => {
    if (!dashboardReady) return
    const controller = new AbortController()
    let inFlight = false
    const load = async () => {
      if (inFlight || document.hidden) return
      inFlight = true
      try {
        const response = await fetch('/api/weather-entry/status?summary=1', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('Closeout 状态读取失败')
        const payload = await response.json() as EntryDashboardData
        if (!controller.signal.aborted) {
          setEntryData(payload)
          setEntryError(false)
        }
      } catch {
        if (!controller.signal.aborted) setEntryError(true)
      } finally {
        inFlight = false
      }
    }
    void load()
    const interval = window.setInterval(load, 5_000)
    document.addEventListener('visibilitychange', load)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', load)
    }
  }, [dashboardReady])

  useEffect(() => {
    if (!dashboardReady) return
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
  }, [dashboardReady])

  const refresh = useCallback(async (force = false) => {
    refreshInFlightRef.current?.abort()
    const controller = new AbortController()
    refreshInFlightRef.current = controller
    setLoading(true)
    try {
      const response = await fetch(`/api/weather-dashboard?scope=${expanded ? 'market' : 'default'}${force ? '&refresh=1' : ''}`, { cache: 'no-store', signal: controller.signal })
      const payload = await response.json() as DashboardResponse
      if (!response.ok || !payload.success) throw new Error('天气数据加载失败')
      if (controller.signal.aborted) return
      setData(payload)
      setError(null)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '天气数据加载失败')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [expanded])

  useEffect(() => {
    void refresh()
    return () => refreshInFlightRef.current?.abort()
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
  const visibleCards = useMemo(() => cards.filter((card) => expanded ? matchesScoreFilter(card.city.experience.score, scoreFilter) : defaultWeatherCities.some(city => city.id === card.city.id)), [cards, scoreFilter, expanded])
  const marketCount = visibleCards.reduce((total, card) => total + card.markets.length, 0)
  const metarCount = visibleCards.reduce((total, card) => total + card.metarRows.length, 0)
  const errorCount = visibleCards.reduce((total, card) => total + (card.errors.length ? 1 : 0), 0)
  const entryUnavailable = entryError || entryData?.state === 'unconfigured' || entryData?.state === 'unavailable' ||
    Boolean(entryData?.asOf && Date.now() - Date.parse(entryData.asOf) > 20_000)
  const regionCounts = useMemo(() => Object.fromEntries(REGION_OPTIONS.map(({ key }) => [key, cityList.filter((city) => city.region === key).length])) as Record<WeatherCity['region'], number>, [cityList])
  const filteredRegionCounts = useMemo(() => Object.fromEntries(REGION_OPTIONS.map(({ key }) => [key, cityList.filter((city) => city.region === key && (!expanded || matchesScoreFilter(city.experience.score, scoreFilter))).length])) as Record<WeatherCity['region'], number>, [cityList, expanded, scoreFilter])
  const filteredCityCount = useMemo(() => cityList.filter((city) => !expanded || matchesScoreFilter(city.experience.score, scoreFilter)).length, [cityList, expanded, scoreFilter])
  function toggleRegion(region: WeatherCity['region']) {
    setHiddenRegions((current) => current.includes(region) ? current.filter((item) => item !== region) : [...current, region])
  }

  return (
    <div className="min-h-[calc(100vh-112px)] bg-background">
      <div className="market-statusbar sticky top-0 z-30 bg-surface lg:top-12">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5 sm:px-5 lg:px-8">
          {mobile ? <div className="flex items-baseline gap-2"><MobileBrand /><span className="text-xs font-medium text-muted-foreground">Weather</span></div> : <span className="market-heading text-[15px] font-semibold tracking-[-0.01em] text-foreground lg:hidden">天气市场</span>}
          <StatusPill tone={error ? 'danger' : loading ? 'neutral' : 'ok'}>{error ? 'DATA ERROR' : loading ? 'SYNCING' : 'LIVE'}</StatusPill>
          <span className="market-meta hidden font-mono text-[13px] tabular-nums text-subtle-foreground sm:inline">更新 {formatGeneratedAt(data?.generatedAt)}</span>
          <span className="market-meta font-mono text-[13px] tabular-nums text-subtle-foreground">城市 <span className="text-muted-foreground">{visibleCards.length || filteredCityCount}</span> · METAR <span className="text-muted-foreground">{metarCount}</span> · 档位 <span className="text-muted-foreground">{marketCount}</span>{errorCount ? <> · <span className="text-rose-600 dark:text-rose-400">异常 {errorCount}</span></> : null}</span>
          <div className="market-actions ml-auto flex flex-wrap items-center gap-1.5">
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} className="rounded-sm border border-border px-2 py-0.5 text-[13px] hover:bg-surface-muted">{expanded ? '收起其他城市' : mobile ? '展开城市' : '展开其他城市'}</button>
            {expanded && <>
            <div className="flex items-center rounded-sm border border-border" role="group" aria-label="展开其他城市后的评分筛选">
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
            </>}
            <button type="button" onClick={() => void refresh(true)} disabled={loading} className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2 py-0.5 text-[13px] font-medium text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-60"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} />刷新</button>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1600px] px-3 py-3 sm:px-5 lg:px-8">
        {error ? <ConsoleMessage tone="danger" text={<><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</>} /> : null}
        {!data && loading ? <ConsoleMessage text="正在加载天气市场…" /> : null}
        <div className="space-y-2">{REGION_OPTIONS.map((region) => {
          if (expanded && hiddenRegions.includes(region.key)) return null
          const regionCards = visibleCards.filter((card) => card.city.region === region.key)
          if (!regionCards.length && !filteredRegionCounts[region.key]) return null
          return (
            <section key={region.key}>
              <div className="grid grid-cols-1 gap-2 xl:grid-cols-2 xl:gap-x-3">
                {regionCards.map((card) => <CityCard key={`${card.city.id}:${card.date}`} card={card} now={now}
                  nwpOverview={nwpOverviews[card.city.id] ?? null} nwpLoadFailed={nwpOverviewError}
                  entryData={entryData} entryUnavailable={entryUnavailable}
                  onOpenOpinion={() => setOpinionDialog({ card })} onOpenReports={(tab = 'metar') => setReportDialog({ card, tab })}
                  onOpenNwp={() => setNwpDialog({ card })}
                  onOpenBacktest={hasWeatherBacktest(card.city.id) ? () => setBacktestDialog({ city: card.city, topTierPriceCents: topTierPriceCents(card) }) : undefined} />)}
              </div>
              {data && !regionCards.length ? <ConsoleMessage text="该区域暂无返回城市数据" /> : null}
            </section>
          )
        })}</div>
      </div>
      {reportDialog ? <AirportReportsDialog city={reportDialog.card.city} metarRows={reportDialog.card.metarRows} initialTab={reportDialog.tab} onClose={() => setReportDialog(null)} /> : null}
      {backtestDialog ? <WeatherBacktestDialog city={backtestDialog.city} topTierPriceCents={backtestDialog.topTierPriceCents} onClose={() => setBacktestDialog(null)} /> : null}
      {nwpDialog ? <WeatherNwpDialog key={`${nwpDialog.card.city.id}-${nwpDialog.card.date}`} card={nwpDialog.card} marketLabels={(nwpDialog.card.allMarkets ?? nwpDialog.card.markets).map((market) => market.label)} onClose={() => setNwpDialog(null)} /> : null}
      {opinionDialog ? <NwpOpinionDialog key={`${opinionDialog.card.city.id}-${opinionDialog.card.date}`} city={opinionDialog.card.city} date={opinionDialog.card.date} onOpenCurve={() => { setOpinionDialog(null); setNwpDialog(opinionDialog) }} onClose={() => setOpinionDialog(null)} /> : null}
    </div>
  )
}
