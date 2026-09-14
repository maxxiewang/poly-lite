'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BarChart3, RefreshCw } from 'lucide-react'

import { AirportReportsDialog } from './AirportReportsDialog'
import { WeatherBacktestDialog } from './WeatherBacktestDialog'
import { hasWeatherBacktest } from './backtest-studies'
import { weatherCities, type WeatherCity } from './cities'
import { ConsoleMessage, SectionTitle, StatusPill, TableHeader, TableRow } from './weather-ui'

type MetarRow = { observedAtUtc: string; observedAtLocal: string; tempC: number | null; dewpointC: number | null; rawText: string }
type Market = { id: string; label: string; yesPrice: number | null; noPrice: number | null; volume: number | null; liquidity: number | null; acceptingOrders: boolean; updatedAt: string | null }
type WeatherCard = { city: WeatherCity; date: string; eventHref: string; eventTitle: string | null; metarRows: MetarRow[]; markets: Market[]; errors: string[] }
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

function formatLocalTime(city: WeatherCity, now: Date) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: city.timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(now)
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

function CityCard({ card, now, onOpenMetar, onOpenTaf, onOpenBacktest }: { card: WeatherCard; now: Date; onOpenMetar: () => void; onOpenTaf: () => void; onOpenBacktest?: () => void }) {
  const { city } = card
  const metar = summarizeMetar(card.metarRows)
  const highTemperature = formatTemperature(metar.high?.tempC ?? null)

  return (
    <article className={`border border-border bg-surface ${card.errors.length ? 'border-amber-300 dark:border-amber-500/40' : ''}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 border-b border-border-muted px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <a href={card.eventHref} target="_blank" rel="noreferrer" className="text-sm font-semibold tracking-[-0.01em] text-foreground hover:text-teal-700 dark:hover:text-teal-400">{city.nameCn}</a>
          <span className="font-mono text-[13px] text-muted-foreground">{city.airportCode}</span>
          <span className="truncate font-mono text-[13px] font-semibold tabular-nums text-teal-700 dark:text-teal-400">{formatLocalTime(city, now)}</span>
          <span className="truncate text-[11px] text-subtle-foreground">{city.airportName}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={onOpenMetar} className="rounded-sm border border-border px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground hover:bg-surface-muted hover:text-foreground" title="查看当天 METAR 原报文与中文解读">M {card.metarRows.length}</button>
          <button type="button" onClick={onOpenTaf} className="rounded-sm border border-border px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground hover:bg-surface-muted hover:text-foreground" title="查看当前 TAF 原报文与中文翻译">TAF</button>
          {onOpenBacktest ? <button type="button" onClick={onOpenBacktest} className="inline-flex items-center gap-1 rounded-sm border border-teal-700/30 px-1.5 py-0.5 text-[11px] font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-400/30 dark:text-teal-400 dark:hover:bg-teal-400/10" title="查看该城市全量已结算市场日的历史回测"><BarChart3 size={12} />回测</button> : null}
          <a href={card.eventHref} target="_blank" rel="noreferrer" className="rounded-sm border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-surface-muted hover:text-foreground">Polymarket</a>
        </div>
      </header>

      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-b border-border-muted px-3 py-1.5 text-[11px]">
        <span className="text-muted-foreground">当日高点 <span className="font-mono text-xs font-semibold tabular-nums text-foreground">{highTemperature}</span> <span className="font-mono tabular-nums text-subtle-foreground">{metar.high?.observedAtLocal.slice(11) ?? '--'}</span></span>
        <span className="text-muted-foreground">记录 <span className="font-mono text-xs font-semibold tabular-nums text-foreground">{card.metarRows.length}</span></span>
        <span className="text-muted-foreground">市场 <span className="font-mono text-xs font-semibold tabular-nums text-foreground">{card.markets.length}</span></span>
      </div>

      {card.errors.length ? <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] leading-5 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{card.errors.join('；')}</div> : null}

      <section>
        <TableHeader className={TIER_COLUMNS}>
          <span>最高显示价前三档</span>
          <span className="hidden text-right sm:block">温度</span>
          <span className="text-right">Yes</span>
          <span className="text-right">No</span>
        </TableHeader>
        {card.markets.map((market) => {
          const temperature = labelTemperature(market.label)
          return (
            <TableRow key={market.id} className={`${TIER_COLUMNS} py-1.5`}>
              <span className="truncate text-xs text-muted-foreground" title={market.label}>{market.label}</span>
              <span className="hidden text-right font-mono text-xs font-semibold tabular-nums text-foreground sm:block">{temperature}</span>
              <span className="text-right font-mono text-xs font-semibold tabular-nums text-teal-700 dark:text-teal-400">{formatPrice(market.yesPrice)}</span>
              <span className="text-right font-mono text-xs tabular-nums text-muted-foreground">{formatPrice(market.noPrice)}</span>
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
  const [reportDialog, setReportDialog] = useState<{ card: WeatherCard; tab: 'metar' | 'taf' } | null>(null)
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
    const interval = window.setInterval(() => setNow(new Date()), 1_000)
    return () => window.clearInterval(interval)
  }, [])

  const cards = useMemo(() => data?.cards ?? [], [data])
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
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-foreground lg:hidden">天气市场</span>
          <StatusPill tone={error ? 'danger' : loading ? 'neutral' : 'ok'}>{error ? 'DATA ERROR' : loading ? 'SYNCING' : 'LIVE'}</StatusPill>
          <span className="hidden font-mono text-[11px] tabular-nums text-subtle-foreground sm:inline">更新 {formatGeneratedAt(data?.generatedAt)}</span>
          <span className="font-mono text-[11px] tabular-nums text-subtle-foreground">城市 <span className="text-muted-foreground">{cards.length || weatherCities.length}</span> · METAR <span className="text-muted-foreground">{metarCount}</span> · 档位 <span className="text-muted-foreground">{marketCount}</span>{errorCount ? <> · <span className="text-rose-600 dark:text-rose-400">异常 {errorCount}</span></> : null}</span>
          <div className="ml-auto flex items-center gap-1.5">
            <div className="flex items-center rounded-sm border border-border" role="group" aria-label="区域筛选">
              {REGION_OPTIONS.map((region) => {
                const hidden = hiddenRegions.includes(region.key)
                return <button key={region.key} type="button" onClick={() => toggleRegion(region.key)} aria-pressed={!hidden} className={`border-r border-border px-1.5 py-0.5 text-[11px] font-semibold last:border-r-0 ${hidden ? 'text-subtle-foreground line-through hover:bg-surface-muted' : 'text-foreground hover:bg-surface-muted'}`}>{region.label}<span className="ml-1 font-mono text-[10px] tabular-nums text-subtle-foreground">{regionCounts[region.key]}</span></button>
              })}
            </div>
            <button type="button" onClick={() => void refresh(true)} disabled={loading} className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-60"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} />刷新</button>
          </div>
        </div>
        <p className="mx-auto hidden max-w-[1600px] px-3 pb-1 font-mono text-[10px] text-subtle-foreground sm:px-5 lg:block lg:px-8">当地时间为各站点时间；Gamma 显示价格不代表可成交 best ask、深度或 VWAP。</p>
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
                {regionCards.map((card) => <CityCard key={card.city.id} card={card} now={now} onOpenMetar={() => setReportDialog({ card, tab: 'metar' })} onOpenTaf={() => setReportDialog({ card, tab: 'taf' })} onOpenBacktest={hasWeatherBacktest(card.city.id) ? () => setBacktestCity(card.city) : undefined} />)}
              </div>
              {data && !regionCards.length ? <ConsoleMessage text="该区域暂无返回城市数据" /> : null}
            </section>
          )
        })}</div>
      </div>
      {reportDialog ? <AirportReportsDialog city={reportDialog.card.city} metarRows={reportDialog.card.metarRows} initialTab={reportDialog.tab} onClose={() => setReportDialog(null)} /> : null}
      {backtestCity ? <WeatherBacktestDialog city={backtestCity} onClose={() => setBacktestCity(null)} /> : null}
    </div>
  )
}
