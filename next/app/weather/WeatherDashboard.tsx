'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BarChart3, RefreshCw, Thermometer } from 'lucide-react'

import { AirportReportsDialog } from './AirportReportsDialog'
import { WeatherBacktestDialog } from './WeatherBacktestDialog'
import { hasWeatherBacktest } from './backtest-studies'
import { weatherCities, type WeatherCity } from './cities'

type MetarRow = { observedAtUtc: string; observedAtLocal: string; tempC: number | null; dewpointC: number | null; rawText: string }
type Market = { id: string; label: string; yesPrice: number | null; noPrice: number | null; volume: number | null; liquidity: number | null; acceptingOrders: boolean; updatedAt: string | null }
type WeatherCard = { city: WeatherCity; date: string; eventHref: string; eventTitle: string | null; metarRows: MetarRow[]; markets: Market[]; errors: string[] }
type DashboardResponse = { success: boolean; generatedAt: string; cards: WeatherCard[] }

const REGION_OPTIONS: Array<{ key: WeatherCity['region']; label: string }> = [
  { key: 'asia', label: '亚' },
  { key: 'europe', label: '欧' },
  { key: 'america', label: '美' },
]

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

function summarizeMetar(rows: MetarRow[]) {
  const latest = rows[0]
  const high = rows.reduce<MetarRow | undefined>((current, row) => row.tempC != null && (current?.tempC == null || row.tempC > current.tempC) ? row : current, undefined)
  const delta = latest?.tempC != null && rows[1]?.tempC != null ? latest.tempC - rows[1].tempC : null
  return { latest, high, delta }
}

function CityCard({ card, now, onOpenMetar, onOpenTaf, onOpenBacktest }: { card: WeatherCard; now: Date; onOpenMetar: () => void; onOpenTaf: () => void; onOpenBacktest?: () => void }) {
  const { city } = card
  const metar = summarizeMetar(card.metarRows)

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      <header className="border-b border-border-muted px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <a href={card.eventHref} target="_blank" rel="noreferrer" className="text-lg font-semibold text-foreground hover:text-teal-700 dark:hover:text-teal-400">{city.nameCn}</a>
              <span className="font-mono text-sm text-muted-foreground">{city.airportCode}</span>
              <span className="text-xs text-subtle-foreground">{city.airportName}</span>
            </div>
            <p className="mt-1 font-mono text-xs text-teal-700 dark:text-teal-400">当地时间 {formatLocalTime(city, now)} · {city.timezone}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5"><button type="button" onClick={onOpenMetar} className="rounded-md border border-border px-2 py-1 font-mono text-xs font-semibold text-muted-foreground hover:bg-surface-muted" title="查看当天 METAR 原报文与中文解读">M {card.metarRows.length}</button><button type="button" onClick={onOpenTaf} className="rounded-md border border-border px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-surface-muted" title="查看当前 TAF 原报文与中文翻译">TAF</button>{onOpenBacktest ? <button type="button" onClick={onOpenBacktest} className="inline-flex items-center gap-1 rounded-md border border-teal-700/30 px-2 py-1 text-xs font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-400/30 dark:text-teal-400 dark:hover:bg-teal-400/10" title="查看该城市全量已结算市场日的历史回测"><BarChart3 size={13} />回测</button> : null}<a href={card.eventHref} target="_blank" rel="noreferrer" className="rounded-md border border-border px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-surface-muted">Polymarket</a></div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
          <div className="rounded-lg bg-surface-muted px-2.5 py-2"><p className="text-xs text-subtle-foreground">METAR 最新</p><p className="mt-0.5 font-semibold text-foreground">{formatTemperature(metar.latest?.tempC ?? null)}</p><p className="text-xs text-muted-foreground">{metar.latest?.observedAtLocal.slice(11) ?? '--'}</p></div>
          <div className="rounded-lg bg-surface-muted px-2.5 py-2"><p className="text-xs text-subtle-foreground">当日高点</p><p className="mt-0.5 font-semibold text-foreground">{formatTemperature(metar.high?.tempC ?? null)}</p><p className="text-xs text-muted-foreground">{metar.high?.observedAtLocal.slice(11) ?? '--'}</p></div>
          <div className="rounded-lg bg-surface-muted px-2.5 py-2"><p className="text-xs text-subtle-foreground">最近变化</p><p className={`mt-0.5 font-semibold ${metar.delta != null && metar.delta > 0 ? 'text-rose-600' : 'text-foreground'}`}>{metar.delta == null ? '--' : `${metar.delta > 0 ? '+' : ''}${metar.delta.toFixed(0)}°`}</p><p className="text-xs text-muted-foreground">{card.metarRows.length} 条当日记录</p></div>
        </div>
      </header>

      {card.errors.length ? <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800"><AlertTriangle size={14} />{card.errors.join('；')}</div> : null}

      <section>
        <div className="grid grid-cols-[minmax(0,1fr)_54px_54px] gap-2 border-b border-border-muted bg-surface-muted px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-subtle-foreground"><span>最高显示价前三档</span><span className="text-right">Yes</span><span className="text-right">No</span></div>
        {card.markets.map((market) => <div key={market.id} className="grid grid-cols-[minmax(0,1fr)_54px_54px] items-center gap-2 border-b border-border-muted px-4 py-2.5 text-sm last:border-0"><span className="truncate font-medium text-foreground" title={market.label}>{market.label}</span><span className="text-right font-semibold text-teal-700 dark:text-teal-400">{formatPrice(market.yesPrice)}</span><span className="text-right text-muted-foreground">{formatPrice(market.noPrice)}</span></div>)}
        {!card.markets.length ? <p className="px-4 py-6 text-center text-sm text-muted-foreground">当前没有可展示的活动档位</p> : null}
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
  const regionCounts = useMemo(() => Object.fromEntries(REGION_OPTIONS.map(({ key }) => [key, weatherCities.filter((city) => city.region === key).length])) as Record<WeatherCity['region'], number>, [])

  function toggleRegion(region: WeatherCity['region']) {
    setHiddenRegions((current) => current.includes(region) ? current.filter((item) => item !== region) : [...current, region])
  }

  return (
    <div className="min-h-[calc(100vh-48px)] bg-background">
      <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 lg:px-8">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div><div className="flex items-center gap-2"><Thermometer className="text-teal-700 dark:text-teal-400" size={22} /><h1 className="text-xl font-semibold text-foreground">天气市场</h1></div><p className="mt-1 text-sm text-muted-foreground">METAR 实况、当地时间与最高显示价前三档 Polymarket 温度合约</p><p className="mt-1 text-xs text-subtle-foreground">城市 {cards.length || weatherCities.length} · METAR {metarCount} 条 · 展示档位 {marketCount} 个 · Gamma 的显示价格不代表可成交 best ask、深度或 VWAP。</p></div>
          <div className="flex items-center gap-2"><div className="flex rounded-md border border-border bg-surface p-1">{REGION_OPTIONS.map((region) => { const hidden = hiddenRegions.includes(region.key); return <button key={region.key} type="button" onClick={() => toggleRegion(region.key)} aria-pressed={!hidden} className={`rounded px-2 py-1 text-xs font-semibold ${hidden ? 'text-subtle-foreground line-through hover:bg-surface-muted' : 'text-foreground hover:bg-surface-muted'}`}>{region.label}<span className="ml-1 font-mono text-subtle-foreground">{regionCounts[region.key]}</span></button> })}</div><button type="button" onClick={() => void refresh(true)} disabled={loading} className="inline-flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-muted-foreground shadow-sm hover:bg-surface-muted disabled:opacity-60"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} />刷新</button></div>
        </div>
        {error ? <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div> : null}
        {!data && loading ? <p className="py-16 text-center text-sm text-muted-foreground">正在加载天气市场…</p> : null}
        <div className="space-y-8">{REGION_OPTIONS.map((region) => {
          if (hiddenRegions.includes(region.key)) return null
          const regionCards = cards.filter((card) => card.city.region === region.key)
          return <section key={region.key}><div className="mb-3 flex items-center gap-2"><h2 className="text-sm font-semibold text-foreground">{region.label}洲 / 区域</h2><span className="font-mono text-xs text-subtle-foreground">{regionCards.length || regionCounts[region.key]} 城</span></div><div className="grid grid-cols-1 gap-4 xl:grid-cols-2">{regionCards.map((card) => <CityCard key={card.city.id} card={card} now={now} onOpenMetar={() => setReportDialog({ card, tab: 'metar' })} onOpenTaf={() => setReportDialog({ card, tab: 'taf' })} onOpenBacktest={hasWeatherBacktest(card.city.id) ? () => setBacktestCity(card.city) : undefined} />)}</div>{data && !regionCards.length ? <p className="rounded-lg border border-border bg-surface px-4 py-5 text-center text-sm text-muted-foreground">该区域暂无返回城市数据</p> : null}</section>
        })}</div>
      </div>
      {reportDialog ? <AirportReportsDialog city={reportDialog.card.city} metarRows={reportDialog.card.metarRows} initialTab={reportDialog.tab} onClose={() => setReportDialog(null)} /> : null}
      {backtestCity ? <WeatherBacktestDialog city={backtestCity} onClose={() => setBacktestCity(null)} /> : null}
    </div>
  )
}
