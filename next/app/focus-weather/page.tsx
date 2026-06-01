'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ExternalLink, LineChart, Pin, RefreshCw, Thermometer } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'
import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { WeatherEvidenceDialog } from '@/app/weather-market/components/WeatherEvidenceDialog'

type MetarRow = {
  observed_at_utc: string
  observed_at_local: string
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  raw_text: string
}

type MetarResponse = {
  success: boolean
  rows?: MetarRow[]
  error?: string
  detail?: string
}

type MarketRank = {
  id: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
  noPrice: number | null
  volume: number | null
  liquidity: number | null
  acceptingOrders: boolean
  updatedAt: string | null
}

type MarketCard = {
  city: City
  slug: string
  href: string
  success: boolean
  data?: {
    eventTitle: string
    eventUpdatedAt: string | null
    marketCount: number
    topMarkets: MarketRank[]
  }
  error?: string
}

type MarketResponse = {
  success: boolean
  dateSlug: string
  cards?: MarketCard[]
  error?: string
  detail?: string
}

type FocusCityState = {
  city: City
  loading: boolean
  error: string | null
  metarRows: MetarRow[]
  marketCard: MarketCard | null
  updatedAt: string | null
}

const FOCUS_CITY_IDS = [4, 5, 6, 7, 8, 48, 10, 49, 39]
const PIN_STORAGE_KEY = 'poly-lite:focus-weather:pinned-city-ids'
const REFRESH_INTERVAL_MS = 60_000

const focusCities = FOCUS_CITY_IDS.map((id) => cities.find((city) => city.id === id)).filter((city): city is City => Boolean(city))

function getFormattedDateForUrl(date = new Date()) {
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  return `${months[date.getMonth()]}-${date.getDate()}-${date.getFullYear()}`
}

function formatTemp(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(digits)}°C`
}

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `$${value.toFixed(2)}`
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}%`
}

function formatMoney(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `$${Math.round(value).toLocaleString()}`
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  const date = new Date(normalized)
  if (!Number.isNaN(date.getTime())) {
    return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  }
  const match = value.match(/(?:T|\s|^)(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : '--'
}

function getLocalTime(city: City) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: city.timezone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date())
}

function compactMarketLabel(label: string) {
  return label
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function summarizeMetar(rows: MetarRow[]) {
  const latest = rows[0] ?? null
  const numericTemps = rows.map((row) => row.temp_c).filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const high = numericTemps.length ? Math.max(...numericTemps) : null
  const previous = rows[1] ?? null
  const delta =
    latest?.temp_c != null && previous?.temp_c != null && Number.isFinite(latest.temp_c - previous.temp_c)
      ? latest.temp_c - previous.temp_c
      : null

  return {
    count: rows.length,
    latest,
    high,
    delta,
  }
}

async function loadCityState(city: City, dateSlug: string): Promise<FocusCityState> {
  const [metarResponse, marketResponse] = await Promise.all([
    fetch(`/api/weather-analysis/metar?cityId=${city.id}`, { cache: 'no-store' }),
    fetch(`/api/weather-analysis/market-rankings?date=${dateSlug}&cityId=${city.id}`, { cache: 'no-store' }),
  ])

  const metarPayload = (await metarResponse.json()) as MetarResponse
  const marketPayload = (await marketResponse.json()) as MarketResponse

  const errors: string[] = []
  if (!metarResponse.ok || !metarPayload.success) {
    errors.push(metarPayload.detail || metarPayload.error || 'METAR 加载失败')
  }
  if (!marketResponse.ok || !marketPayload.success) {
    errors.push(marketPayload.detail || marketPayload.error || '盘口加载失败')
  }

  const marketCard = marketPayload.cards?.[0] ?? null
  if (marketCard && !marketCard.success) {
    errors.push(marketCard.error || '暂无 Polymarket 事件')
  }

  return {
    city,
    loading: false,
    error: errors.length ? errors.join(' / ') : null,
    metarRows: metarPayload.rows ?? [],
    marketCard,
    updatedAt: new Date().toISOString(),
  }
}

function MarketRow({ market, fallbackHref }: { market: MarketRank; fallbackHref: string }) {
  const href = market.slug ? `https://polymarket.com/event/${market.slug}` : fallbackHref

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="grid grid-cols-[minmax(92px,1fr)_72px_72px_84px] items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50"
    >
      <div className="min-w-0">
        <div className="truncate font-semibold text-slate-950">{compactMarketLabel(market.label)}</div>
        <div className="mt-0.5 text-xs text-slate-400">{market.acceptingOrders ? '开放' : '暂停'} · {formatMoney(market.volume)}</div>
      </div>
      <div className="text-right">
        <div className="font-semibold text-emerald-700">{formatPercent(market.yesPrice)}</div>
        <div className="text-xs text-slate-400">{formatPrice(market.yesPrice)}</div>
      </div>
      <div className="text-right">
        <div className="font-semibold text-rose-600">{formatPercent(market.noPrice)}</div>
        <div className="text-xs text-slate-400">{formatPrice(market.noPrice)}</div>
      </div>
      <div className="text-right text-xs text-slate-500">{market.updatedAt ? formatTime(market.updatedAt) : '--'}</div>
    </a>
  )
}

function FocusWeatherCard({
  state,
  pinned,
  onTogglePin,
  onOpenEvidence,
  onRefresh,
}: {
  state: FocusCityState
  pinned: boolean
  onTogglePin: () => void
  onOpenEvidence: () => void
  onRefresh: () => void
}) {
  const city = state.city
  const metar = summarizeMetar(state.metarRows)
  const markets = state.marketCard?.data?.topMarkets ?? []
  const eventHref = state.marketCard?.href ?? '#'

  return (
    <article className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="truncate text-base font-semibold text-slate-950">{city.nameCn}</div>
            <div className="text-sm font-medium text-slate-500">{city.nameEn}</div>
            {pinned ? <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-700">置顶</span> : null}
          </div>
          <div className="mt-1 truncate text-xs text-slate-500">
            {city.airportCode || '--'} · {city.airportName || '--'} · 本地 {getLocalTime(city)}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onTogglePin}
            title={pinned ? '取消置顶' : '置顶'}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-md border ${
              pinned ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
            }`}
          >
            <Pin size={15} />
          </button>
          <button
            type="button"
            onClick={onOpenEvidence}
            title="机场实况与模型温度曲线"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <LineChart size={15} />
          </button>
          <a
            href={eventHref}
            target="_blank"
            rel="noreferrer"
            title="打开 Polymarket"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <ExternalLink size={15} />
          </a>
          <button
            type="button"
            onClick={onRefresh}
            disabled={state.loading}
            title="刷新这座城市"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw size={15} className={state.loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-px bg-slate-100">
        <div className="bg-white px-4 py-3">
          <div className="text-xs font-medium text-slate-400">最新 METAR</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-slate-950">{formatTemp(metar.latest?.temp_c)}</span>
            <span className="text-xs font-medium text-slate-500">{formatTime(metar.latest?.observed_at_local)}</span>
          </div>
        </div>
        <div className="bg-white px-4 py-3">
          <div className="text-xs font-medium text-slate-400">今日条数</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">{metar.count}</div>
        </div>
        <div className="bg-white px-4 py-3">
          <div className="text-xs font-medium text-slate-400">今日高点</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-slate-950">{formatTemp(metar.high)}</span>
            <span className={metar.delta != null && metar.delta > 0 ? 'text-xs font-semibold text-rose-600' : 'text-xs font-semibold text-slate-400'}>
              {metar.delta == null ? '--' : `${metar.delta >= 0 ? '+' : ''}${metar.delta.toFixed(0)}°`}
            </span>
          </div>
        </div>
      </div>

      {state.error ? (
        <div className="flex items-center gap-2 border-t border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          <AlertTriangle size={14} />
          <span className="truncate">{state.error}</span>
        </div>
      ) : null}

      <div className="border-t border-slate-100">
        <div className="grid grid-cols-[minmax(92px,1fr)_72px_72px_84px] gap-2 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-500">
          <div>盘口三档</div>
          <div className="text-right">Yes</div>
          <div className="text-right">No</div>
          <div className="text-right">更新</div>
        </div>
        <div className="divide-y divide-slate-100">
          {state.loading && !markets.length ? (
            <div className="flex h-28 items-center justify-center text-sm text-slate-500">正在加载...</div>
          ) : null}
          {!state.loading && !markets.length ? (
            <div className="flex h-28 items-center justify-center text-sm text-slate-500">暂无可展示盘口</div>
          ) : null}
          {markets.map((market) => (
            <MarketRow key={market.id} market={market} fallbackHref={eventHref} />
          ))}
        </div>
      </div>

      <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
        刷新 {state.updatedAt ? formatTime(state.updatedAt) : '--'}
      </div>
    </article>
  )
}

export default function FocusWeatherPage() {
  const [cityStates, setCityStates] = useState<Record<number, FocusCityState>>(() =>
    Object.fromEntries(
      focusCities.map((city) => [
        city.id,
        {
          city,
          loading: true,
          error: null,
          metarRows: [],
          marketCard: null,
          updatedAt: null,
        } satisfies FocusCityState,
      ]),
    ),
  )
  const [pinnedCityIds, setPinnedCityIds] = useState<number[]>([])
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [loadingAll, setLoadingAll] = useState(false)
  const [dateSlug, setDateSlug] = useState(() => getFormattedDateForUrl())

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PIN_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        setPinnedCityIds(parsed.filter((item): item is number => typeof item === 'number' && focusCities.some((city) => city.id === item)))
      }
    } catch {
      setPinnedCityIds([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(pinnedCityIds))
  }, [pinnedCityIds])

  const refreshCity = useCallback(
    async (city: City) => {
      setCityStates((current) => ({
        ...current,
        [city.id]: {
          ...(current[city.id] ?? { city, error: null, metarRows: [], marketCard: null, updatedAt: null }),
          loading: true,
        },
      }))

      try {
        const next = await loadCityState(city, dateSlug)
        setCityStates((current) => ({ ...current, [city.id]: next }))
      } catch (error) {
        setCityStates((current) => ({
          ...current,
          [city.id]: {
            ...(current[city.id] ?? { city, metarRows: [], marketCard: null, updatedAt: null }),
            city,
            loading: false,
            error: error instanceof Error ? error.message : '加载失败',
          },
        }))
      }
    },
    [dateSlug],
  )

  const refreshAll = useCallback(async () => {
    setLoadingAll(true)
    const nextDateSlug = getFormattedDateForUrl()
    setDateSlug(nextDateSlug)
    setCityStates((current) =>
      Object.fromEntries(
        focusCities.map((city) => [
          city.id,
          {
            ...(current[city.id] ?? { city, error: null, metarRows: [], marketCard: null, updatedAt: null }),
            city,
            loading: true,
          } satisfies FocusCityState,
        ]),
      ),
    )

    const results = await Promise.all(
      focusCities.map(async (city) => {
        try {
          return await loadCityState(city, nextDateSlug)
        } catch (error) {
          return {
            city,
            loading: false,
            error: error instanceof Error ? error.message : '加载失败',
            metarRows: [],
            marketCard: null,
            updatedAt: new Date().toISOString(),
          } satisfies FocusCityState
        }
      }),
    )

    setCityStates(Object.fromEntries(results.map((state) => [state.city.id, state])))
    setLoadingAll(false)
  }, [])

  useEffect(() => {
    void refreshAll()
    const interval = setInterval(() => void refreshAll(), REFRESH_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [refreshAll])

  function togglePin(cityId: number) {
    setPinnedCityIds((current) => {
      if (current.includes(cityId)) return current.filter((id) => id !== cityId)
      return [cityId, ...current]
    })
  }

  const orderedStates = useMemo(() => {
    const pinRank = new Map(pinnedCityIds.map((cityId, index) => [cityId, index]))
    return focusCities
      .map((city) => cityStates[city.id])
      .filter((state): state is FocusCityState => Boolean(state))
      .sort((left, right) => {
        const leftPinned = pinRank.has(left.city.id)
        const rightPinned = pinRank.has(right.city.id)
        if (leftPinned && rightPinned) return (pinRank.get(left.city.id) ?? 0) - (pinRank.get(right.city.id) ?? 0)
        if (leftPinned) return -1
        if (rightPinned) return 1
        return FOCUS_CITY_IDS.indexOf(left.city.id) - FOCUS_CITY_IDS.indexOf(right.city.id)
      })
  }, [cityStates, pinnedCityIds])

  const totalMetarRows = orderedStates.reduce((sum, state) => sum + state.metarRows.length, 0)
  const totalMarkets = orderedStates.reduce((sum, state) => sum + (state.marketCard?.data?.topMarkets.length ?? 0), 0)

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-64px)] bg-slate-100">
        <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 lg:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Thermometer className="text-rose-600" size={22} />
                <h1 className="text-xl font-semibold text-slate-950">重点天气</h1>
                <span className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600">CN + 釜山</span>
              </div>
              <div className="mt-1 text-sm text-slate-500">
                {dateSlug} / METAR {totalMetarRows} 条 / 盘口 {totalMarkets} 档
              </div>
            </div>

            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={loadingAll}
              className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw size={16} className={loadingAll ? 'animate-spin' : ''} />
              刷新全部
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {orderedStates.map((state) => (
              <FocusWeatherCard
                key={state.city.id}
                state={state}
                pinned={pinnedCityIds.includes(state.city.id)}
                onTogglePin={() => togglePin(state.city.id)}
                onOpenEvidence={() => setEvidenceCity(state.city)}
                onRefresh={() => void refreshCity(state.city)}
              />
            ))}
          </div>
        </div>
      </div>

      <WeatherEvidenceDialog city={evidenceCity} onClose={() => setEvidenceCity(null)} />
    </PCLayout>
  )
}
