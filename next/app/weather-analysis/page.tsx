'use client'

import { useCallback, useEffect, useState } from 'react'

import { PCLayout } from '@/components/layout/PCLayout'
import { CityTimeListCard } from '@/app/weatherlist/components/CityTimeListCard'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '@/app/weatherlist/helpers'
import type { City } from '@/app/weatherlist/types'

import type { NwpPanelData } from './components/NwpAnalysisPanel'
import { WeatherMarketRankingCard } from './components/WeatherMarketRankingCard'
import { useWeatherCities } from './useWeatherCities'

type MarketCard = {
  city: City
  slug: string
  href: string
  success: boolean
  error?: string
  data?: {
    topMarkets: Array<{
      id: string
      label: string
      question: string
      slug: string
      yesAssetId: string | null
      noAssetId: string | null
      yesPrice: number | null
    }>
    eventTitle?: string
  }
}

type WeatherMarketRankingResponse = {
  success: boolean
  cards?: MarketCard[]
  error?: string
  detail?: string
}

type TomorrowForecastResponse = {
  success: boolean
  runId?: number
  data?: {
    cityId: number
    date: string
    resolvedLocation: string
    coordinates: {
      lat: number | null
      lon: number | null
    }
    todayHighTempC: number | null
    todayLowTempC: number | null
    todayAvgTempC: number | null
    peakTimeLocal: string | null
    rawMinutelyFirst: {
      time: string
      values: Record<string, number | string | null>
    } | null
    rawHourlyFirst: {
      time: string
      values: Record<string, number | string | null>
    } | null
    currentHour: {
      time: string
      localTime: string
      temperature: number | null
      apparent: number | null
    } | null
    hourlyRows: Array<{
      time: string
      localTime: string
      temperature: number | null
      apparent: number | null
    }>
    peakHours: Array<{
      time: string
      localTime: string
      temperature: number | null
      apparent: number | null
    }>
  }
  error?: string
  detail?: string
}

type TomorrowTrackedCity = {
  city_id: number
  city_name: string
  airport_code: string | null
  timezone: string
  enabled: number
  interval_minutes: number
  last_requested_at_utc: string | null
  next_requested_at_utc: string | null
  last_error: string | null
  updated_at: string
}

type TomorrowTrackResponse = {
  success: boolean
  trackedCities?: TomorrowTrackedCity[]
  trackedCity?: TomorrowTrackedCity | null
  data?: TomorrowForecastResponse['data']
  runId?: number
  error?: string
  detail?: string
}

type TomorrowHistoryRun = {
  id: number
  requestedAtUtc: string
  requestedAtLocal: string
  todayHighTempC: number | null
  peakTempC: number | null
  peakTimeLocal: string | null
  source: string
  points: Array<{
    time: string
    localTime: string
    localDate: string
    temperature: number | null
    apparent: number | null
  }>
}

type TomorrowHistoryResponse = {
  success: boolean
  data?: {
    cityId: number
    date: string
    runs: TomorrowHistoryRun[]
  }
  error?: string
  detail?: string
}

type MetarResponse = {
  success: boolean
  rows?: Array<{
    observed_at_utc: string
    observed_at_local: string
    temp_c: number | null
    dewpoint_c: number | null
    spread_c: number | null
    raw_text: string
  }>
  error?: string
  detail?: string
}

type NwpAnalysisResponse = {
  success: boolean
  data?: NwpPanelData
  error?: string
  detail?: string
}

type WeatherTrendAnalysis = {
  metar_weather_analysis: string
  ecmwf_forecast_analysis: string
}

type WeatherTrendResponse = {
  success: boolean
  data?: {
    analysis: WeatherTrendAnalysis
    analyzedAt: string
    modelName: string
    durationMs: number
  }
  error?: string
  detail?: string
}

type ClobCaptureSession = {
  id: number
  city_name: string
  event_slug: string
  event_title: string
  line_label: string
  temp_c: number | null
  yes_asset_id: string
  no_asset_id: string
  status: 'running' | 'stopped' | 'expired'
}

type ClobCapturesResponse = {
  success: boolean
  captures?: ClobCaptureSession[]
  error?: string
  detail?: string
}

type ClobCaptureCreateResponse = {
  success: boolean
  sessionId?: number
  error?: string
  detail?: string
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 160)}`)
  }
}

function formatIsoDateInTimeZone(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function useCityTimeClocks(cityList: City[]) {
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>({})
  const [currentDates, setCurrentDates] = useState<Record<number, string>>({})
  const [todayUrlDate, setTodayUrlDate] = useState<string>('')

  useEffect(() => {
    setTodayUrlDate(getFormattedDateForUrl())

    const updateTimes = () => {
      const times: Record<number, string> = {}
      const dates: Record<number, string> = {}

      cityList.forEach((city) => {
        times[city.id] = formatLocalTime(city.timezone)
        dates[city.id] = formatLocalDate(city.timezone)
      })

      setCurrentTimes(times)
      setCurrentDates(dates)
    }

    updateTimes()
    const interval = setInterval(updateTimes, 1000)
    return () => clearInterval(interval)
  }, [cityList])

  return { currentDates, currentTimes, todayUrlDate }
}

export default function WeatherAnalysisPage() {
  const [cards, setCards] = useState<MarketCard[]>([])
  const [error, setError] = useState<string | null>(null)
  const [showCityList, setShowCityList] = useState(false)
  const [expandedMap, setExpandedMap] = useState<Record<number, boolean>>({})
  const [refreshingMap, setRefreshingMap] = useState<Record<number, boolean>>({})
  const [tomorrowLoadingMap, setTomorrowLoadingMap] = useState<Record<number, boolean>>({})
  const [tomorrowErrorMap, setTomorrowErrorMap] = useState<Record<number, string | null>>({})
  const [tomorrowDataMap, setTomorrowDataMap] = useState<Record<number, NonNullable<TomorrowForecastResponse['data']> | null>>({})
  const [tomorrowTrackedMap, setTomorrowTrackedMap] = useState<Record<number, TomorrowTrackedCity | null>>({})
  const [tomorrowTrackingLoadingMap, setTomorrowTrackingLoadingMap] = useState<Record<number, boolean>>({})
  const [tomorrowHistoryMap, setTomorrowHistoryMap] = useState<Record<number, TomorrowHistoryRun[]>>({})
  const [metarLoadingMap, setMetarLoadingMap] = useState<Record<number, boolean>>({})
  const [metarErrorMap, setMetarErrorMap] = useState<Record<number, string | null>>({})
  const [metarRowsMap, setMetarRowsMap] = useState<Record<number, NonNullable<MetarResponse['rows']> | null>>({})
  const [nwpLoadingMap, setNwpLoadingMap] = useState<Record<number, boolean>>({})
  const [nwpErrorMap, setNwpErrorMap] = useState<Record<number, string | null>>({})
  const [nwpDataMap, setNwpDataMap] = useState<Record<number, NwpPanelData | null>>({})
  const [trendLoadingMap, setTrendLoadingMap] = useState<Record<number, boolean>>({})
  const [trendErrorMap, setTrendErrorMap] = useState<Record<number, string | null>>({})
  const [trendDataMap, setTrendDataMap] = useState<Record<number, NonNullable<WeatherTrendResponse['data']> | null>>({})
  const [runningClobCaptureIds, setRunningClobCaptureIds] = useState<Record<string, number>>({})
  const [clobCaptureBusyMap, setClobCaptureBusyMap] = useState<Record<string, boolean>>({})
  const { appendTradingNote, cities: fallbackCities, deleteTradingNote, updateTradingNote } = useWeatherCities()
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks(fallbackCities)
  const visibleCards = fallbackCities.map((city) => city.id)
  const allExpanded = visibleCards.length > 0 && visibleCards.every((id) => expandedMap[id] ?? false)

  function buildCityEventSlug(cityNameEn: string, dateSlug: string) {
    return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${dateSlug}`
  }

  function getLoadedCard(cityId: number) {
    return cards.find((card) => card.city.id === cityId)
  }

  function buildCaptureKey(eventSlug: string, lineLabel: string, yesAssetId: string, noAssetId: string) {
    return [eventSlug, lineLabel, yesAssetId, noAssetId].join('|')
  }

  const loadRunningClobCaptures = useCallback(async () => {
    try {
      const response = await fetch('/api/clob-captures?status=running&limit=500', { cache: 'no-store' })
      const payload = (await response.json()) as ClobCapturesResponse
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || '无法加载录制状态')
      }
      const next: Record<string, number> = {}
      ;(payload.captures ?? []).forEach((session) => {
        next[buildCaptureKey(session.event_slug, session.line_label, session.yes_asset_id, session.no_asset_id)] = session.id
      })
      setRunningClobCaptureIds(next)
    } catch (captureError) {
      console.error('[weather-analysis] failed to load CLOB capture sessions', captureError)
    }
  }, [])

  const toggleClobCapture = useCallback(
    async (input: {
      key: string
      sessionId?: number
      cityName: string
      eventSlug: string
      eventTitle: string
      lineLabel: string
      yesAssetId: string
      noAssetId: string
    }) => {
      setClobCaptureBusyMap((current) => ({ ...current, [input.key]: true }))
      setError(null)
      try {
        if (input.sessionId) {
          const response = await fetch(`/api/clob-captures/${input.sessionId}`, { method: 'POST' })
          const payload = (await response.json()) as { success: boolean; error?: string; detail?: string }
          if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || '停止录制失败')
          setRunningClobCaptureIds((current) => {
            const next = { ...current }
            delete next[input.key]
            return next
          })
          return
        }

        const response = await fetch('/api/clob-captures', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cityName: input.cityName,
            eventSlug: input.eventSlug,
            eventTitle: input.eventTitle,
            lineLabel: input.lineLabel,
            yesAssetId: input.yesAssetId,
            noAssetId: input.noAssetId,
          }),
        })
        const payload = (await response.json()) as ClobCaptureCreateResponse
        if (!response.ok || !payload.success || !payload.sessionId) {
          throw new Error(payload.detail || payload.error || '创建录制失败')
        }
        setRunningClobCaptureIds((current) => ({ ...current, [input.key]: payload.sessionId! }))
      } catch (captureError) {
        const message = captureError instanceof Error ? captureError.message : '录制操作失败'
        setError(message)
      } finally {
        setClobCaptureBusyMap((current) => ({ ...current, [input.key]: false }))
      }
    },
    [],
  )

  const fetchCityCard = async (cityId: number) => {
    if (!todayUrlDate) return

    try {
      setRefreshingMap((current) => ({ ...current, [cityId]: true }))
      setError(null)
      const response = await fetch(`/api/weather-analysis/market-rankings?date=${todayUrlDate}&cityId=${cityId}`, {
        cache: 'no-store',
      })
      const payload = (await response.json()) as WeatherMarketRankingResponse
      if (!response.ok || !payload.success || !payload.cards?.length) {
        throw new Error(payload.detail || payload.error || '无法刷新该城市盘口')
      }

      const refreshedCard = payload.cards[0]
      setCards((current) => {
        const existingIndex = current.findIndex((card) => card.city.id === cityId)
        if (existingIndex === -1) return [...current, refreshedCard]

        const next = [...current]
        next[existingIndex] = refreshedCard
        return next
      })
    } catch (refreshError) {
      console.error('[weather-analysis] failed to refresh city market rankings', cityId, refreshError)
      const fallbackCity = fallbackCities.find((city) => city.id === cityId)
      if (fallbackCity) {
        const fallbackCard: MarketCard = {
          city: fallbackCity,
          slug: todayUrlDate ? buildCityEventSlug(fallbackCity.nameEn, todayUrlDate) : '',
          href: todayUrlDate ? `https://polymarket.com/event/${buildCityEventSlug(fallbackCity.nameEn, todayUrlDate)}` : '#',
          success: false,
          error: refreshError instanceof Error ? refreshError.message : '无法刷新该城市盘口',
        }

        setCards((current) => {
          const existingIndex = current.findIndex((card) => card.city.id === cityId)
          if (existingIndex === -1) return [...current, fallbackCard]

          const next = [...current]
          next[existingIndex] = fallbackCard
          return next
        })
      }
    } finally {
      setRefreshingMap((current) => ({ ...current, [cityId]: false }))
    }
  }

  const loadMetarRows = async (cityId: number) => {
    if (metarLoadingMap[cityId]) return

    try {
      setMetarLoadingMap((current) => ({ ...current, [cityId]: true }))
      setMetarErrorMap((current) => ({ ...current, [cityId]: null }))
      const response = await fetch(`/api/weather-analysis/metar?cityId=${cityId}`, {
        cache: 'no-store',
      })
      const payload = (await response.json()) as MetarResponse

      if (!response.ok || !payload.success || !payload.rows) {
        throw new Error(payload.detail || payload.error || '无法获取 METAR 报文')
      }

      setMetarRowsMap((current) => ({ ...current, [cityId]: payload.rows! }))
    } catch (metarError) {
      console.error('[weather-analysis] failed to load metar rows', cityId, metarError)
      setMetarErrorMap((current) => ({
        ...current,
        [cityId]: metarError instanceof Error ? metarError.message : '无法获取 METAR 报文',
      }))
    } finally {
      setMetarLoadingMap((current) => ({ ...current, [cityId]: false }))
    }
  }

  const loadTomorrowHistory = useCallback(async (cityId: number) => {
    try {
      const response = await fetch(`/api/weather-analysis/tomorrow-forecast/history?cityId=${cityId}&limit=6`, {
        cache: 'no-store',
      })
      const payload = await readJsonResponse<TomorrowHistoryResponse>(response)
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取 Tomorrow.io 历史')
      }

      setTomorrowHistoryMap((current) => ({ ...current, [cityId]: payload.data!.runs }))
    } catch (historyError) {
      console.error('[weather-analysis] failed to load tomorrow history', cityId, historyError)
    }
  }, [])

  const loadTomorrowForecast = async (cityId: number) => {
    if (tomorrowLoadingMap[cityId]) return
    try {
      setTomorrowLoadingMap((current) => ({ ...current, [cityId]: true }))
      setTomorrowErrorMap((current) => ({ ...current, [cityId]: null }))
      const response = await fetch(`/api/weather-analysis/tomorrow-forecast?cityId=${cityId}`, {
        cache: 'no-store',
      })
      const payload = (await response.json()) as TomorrowForecastResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取 Tomorrow.io 预测')
      }

      setTomorrowDataMap((current) => ({ ...current, [cityId]: payload.data! }))
      void loadTomorrowHistory(cityId)
    } catch (tomorrowError) {
      console.error('[weather-analysis] failed to load tomorrow forecast', cityId, tomorrowError)
      setTomorrowErrorMap((current) => ({
        ...current,
        [cityId]: tomorrowError instanceof Error ? tomorrowError.message : '无法获取 Tomorrow.io 预测',
      }))
    } finally {
      setTomorrowLoadingMap((current) => ({ ...current, [cityId]: false }))
    }
  }

  const loadTomorrowTrackedCities = useCallback(async () => {
    try {
      const response = await fetch('/api/weather-analysis/tomorrow-track', { cache: 'no-store' })
      const payload = await readJsonResponse<TomorrowTrackResponse>(response)
      if (!response.ok || !payload.success || !payload.trackedCities) {
        throw new Error(payload.detail || payload.error || '无法获取 Tomorrow.io 追踪列表')
      }

      const trackedMap = payload.trackedCities.reduce<Record<number, TomorrowTrackedCity | null>>((next, item) => {
          if (item.enabled) next[item.city_id] = item
          return next
        }, {})
      setTomorrowTrackedMap(trackedMap)
      Object.keys(trackedMap).forEach((cityId) => void loadTomorrowHistory(Number(cityId)))
    } catch (trackError) {
      console.error('[weather-analysis] failed to load tomorrow tracked cities', trackError)
    }
  }, [loadTomorrowHistory])

  const toggleTomorrowTracking = async (cityId: number) => {
    if (tomorrowTrackingLoadingMap[cityId]) return

    try {
      setTomorrowTrackingLoadingMap((current) => ({ ...current, [cityId]: true }))
      setTomorrowErrorMap((current) => ({ ...current, [cityId]: null }))

      if (tomorrowTrackedMap[cityId]) {
        const response = await fetch(`/api/weather-analysis/tomorrow-track?cityId=${cityId}`, {
          method: 'DELETE',
        })
        const payload = await readJsonResponse<TomorrowTrackResponse>(response)
        if (!response.ok || !payload.success) {
          throw new Error(payload.detail || payload.error || '无法停止 Tomorrow.io 追踪')
        }

        setTomorrowTrackedMap((current) => ({ ...current, [cityId]: null }))
        return
      }

      const response = await fetch('/api/weather-analysis/tomorrow-track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityId, intervalMinutes: 20 }),
      })
      const payload = await readJsonResponse<TomorrowTrackResponse>(response)
      if (!response.ok || !payload.success || !payload.trackedCity) {
        throw new Error(payload.detail || payload.error || '无法开启 Tomorrow.io 追踪')
      }

      setTomorrowTrackedMap((current) => ({ ...current, [cityId]: payload.trackedCity! }))
      if (payload.data) {
        setTomorrowDataMap((current) => ({ ...current, [cityId]: payload.data! }))
      }
      void loadTomorrowHistory(cityId)
    } catch (trackError) {
      console.error('[weather-analysis] failed to toggle tomorrow tracking', cityId, trackError)
      setTomorrowErrorMap((current) => ({
        ...current,
        [cityId]: trackError instanceof Error ? trackError.message : '无法切换 Tomorrow.io 追踪',
      }))
    } finally {
      setTomorrowTrackingLoadingMap((current) => ({ ...current, [cityId]: false }))
    }
  }

  const loadNwpAnalysis = useCallback(async (cityId: number, forceRefresh = false) => {
    if (nwpLoadingMap[cityId]) return
    if (!forceRefresh && nwpDataMap[cityId]) return

    try {
      setNwpLoadingMap((current) => ({ ...current, [cityId]: true }))
      setNwpErrorMap((current) => ({ ...current, [cityId]: null }))
      const city = fallbackCities.find((item) => item.id === cityId)
      const date = city ? formatIsoDateInTimeZone(city.timezone) : new Date().toISOString().slice(0, 10)
      const response = await fetch(`/api/weather-analysis/nwp?cityId=${cityId}&date=${date}`, {
        cache: 'no-store',
      })
      const payload = await readJsonResponse<NwpAnalysisResponse>(response)
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取当日模型数据')
      }

      setNwpDataMap((current) => ({ ...current, [cityId]: payload.data! }))
    } catch (nwpError) {
      console.error('[weather-analysis] failed to load nwp analysis', cityId, nwpError)
      setNwpErrorMap((current) => ({
        ...current,
        [cityId]: nwpError instanceof Error ? nwpError.message : '无法获取当日模型数据',
      }))
    } finally {
      setNwpLoadingMap((current) => ({ ...current, [cityId]: false }))
    }
  }, [fallbackCities, nwpDataMap, nwpLoadingMap])

  const runTrendAnalysis = async (cityId: number) => {
    if (trendLoadingMap[cityId]) return

    try {
      setTrendLoadingMap((current) => ({ ...current, [cityId]: true }))
      setTrendErrorMap((current) => ({ ...current, [cityId]: null }))

      const city = fallbackCities.find((item) => item.id === cityId)
      const nwpData = nwpDataMap[cityId]
      const metarRows = metarRowsMap[cityId] ?? []

      if (!city) throw new Error('城市不存在')
      if (!nwpData) throw new Error('请先等待 ECMWF 模型加载完成')
      if (!metarRows.length) throw new Error('请先等待 METAR 实况加载完成')

      const response = await fetch('/api/weather-analysis/llm-trend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          city: {
            id: city.id,
            nameEn: city.nameEn,
            nameCn: city.nameCn,
            airportCode: city.airportCode ?? null,
            airportName: city.airportName ?? null,
            timezone: city.timezone,
          },
          localDate: currentDates[cityId] ?? null,
          localTime: currentTimes[cityId] ?? null,
          metarRows,
          nwpData,
        }),
      })
      const payload = await readJsonResponse<WeatherTrendResponse>(response)
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法生成 AI 天气解读')
      }

      setTrendDataMap((current) => ({ ...current, [cityId]: payload.data! }))
    } catch (trendError) {
      console.error('[weather-analysis] failed to run trend analysis', cityId, trendError)
      setTrendErrorMap((current) => ({
        ...current,
        [cityId]: trendError instanceof Error ? trendError.message : '无法生成 AI 天气解读',
      }))
    } finally {
      setTrendLoadingMap((current) => ({ ...current, [cityId]: false }))
    }
  }

  useEffect(() => {
    fallbackCities.forEach((city) => {
      if (!(expandedMap[city.id] ?? false)) return
      if (nwpDataMap[city.id] || nwpLoadingMap[city.id]) return
      void loadNwpAnalysis(city.id)
    })
  }, [expandedMap, fallbackCities, nwpDataMap, nwpLoadingMap, loadNwpAnalysis])

  useEffect(() => {
    void loadTomorrowTrackedCities()
  }, [loadTomorrowTrackedCities])

  useEffect(() => {
    void loadRunningClobCaptures()
  }, [loadRunningClobCaptures])

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)] bg-stone-50">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <CityTimeListCard
            expanded={showCityList}
            onToggle={() => setShowCityList((value) => !value)}
            cities={fallbackCities}
            currentDates={currentDates}
            currentTimes={currentTimes}
            todayUrlDate={todayUrlDate}
          />

          {error ? (
            <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
              {error}
            </div>
          ) : null}

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={() =>
                setExpandedMap((current) =>
                  visibleCards.reduce<Record<number, boolean>>((next, id) => {
                    next[id] = !allExpanded
                    return next
                  }, { ...current }),
                )
              }
              className="inline-flex items-center rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:border-teal-200 hover:text-teal-700"
            >
              {allExpanded ? '全部折叠' : '全部展开'}
            </button>
          </div>

          <div className="mt-4 grid gap-4">
            {fallbackCities.map((city) => {
              const loadedCard = getLoadedCard(city.id)
              const fallbackSlug = todayUrlDate ? buildCityEventSlug(city.nameEn, todayUrlDate) : ''
              const card = loadedCard ?? {
                city,
                href: fallbackSlug ? `https://polymarket.com/event/${fallbackSlug}` : '#',
                slug: fallbackSlug,
                success: true,
              }
              const cityId = city.id
              const expanded = expandedMap[cityId] ?? false
              const nwpData = nwpDataMap[cityId] ?? null
              const nwpLoading = Boolean(nwpLoadingMap[cityId])
              const nwpError = nwpErrorMap[cityId] ?? null

              return (
              <WeatherMarketRankingCard
                key={`${cityId}-${card.href}`}
                city={city}
                href={card.href}
                expanded={expanded}
                onToggle={() => {
                  const nextExpanded = !expanded
                  setExpandedMap((current) => ({
                    ...current,
                    [cityId]: nextExpanded,
                  }))

                  if (nextExpanded && !getLoadedCard(cityId) && !refreshingMap[cityId]) {
                    void fetchCityCard(cityId)
                  }
                  if (nextExpanded && !metarRowsMap[cityId] && !metarLoadingMap[cityId]) {
                    void loadMetarRows(cityId)
                  }
                }}
                onRefresh={() => void fetchCityCard(cityId)}
                onLoadTomorrow={() => void loadTomorrowForecast(cityId)}
                onToggleTomorrowTracking={() => void toggleTomorrowTracking(cityId)}
                localDate={currentDates[cityId]}
                localTime={currentTimes[cityId]}
                loading={Boolean(refreshingMap[cityId])}
                error={!refreshingMap[cityId] && !card.success ? card.error || '暂无盘口数据' : null}
                tomorrowLoading={Boolean(tomorrowLoadingMap[cityId])}
                tomorrowError={tomorrowErrorMap[cityId] ?? null}
                tomorrowData={tomorrowDataMap[cityId] ?? null}
                tomorrowTracked={Boolean(tomorrowTrackedMap[cityId])}
                tomorrowTrackingLoading={Boolean(tomorrowTrackingLoadingMap[cityId])}
                tomorrowTrackedCity={tomorrowTrackedMap[cityId] ?? null}
                tomorrowHistory={tomorrowHistoryMap[cityId] ?? []}
                metarLoading={Boolean(metarLoadingMap[cityId])}
                metarError={metarErrorMap[cityId] ?? null}
                metarRows={metarRowsMap[cityId] ?? undefined}
                nwpData={nwpData}
                nwpLoading={nwpLoading}
                nwpError={nwpError}
                onRefreshNwp={() => void loadNwpAnalysis(cityId, true)}
                trendLoading={Boolean(trendLoadingMap[cityId])}
                trendError={trendErrorMap[cityId] ?? null}
                trendData={trendDataMap[cityId] ?? null}
                onAnalyzeTrend={() => void runTrendAnalysis(cityId)}
                onAppendTradingNote={(note) => appendTradingNote(cityId, note)}
                onDeleteTradingNote={(logId) => deleteTradingNote(cityId, logId)}
                onUpdateTradingNote={(logId, note) => updateTradingNote(cityId, logId, note)}
                topMarkets={card.data?.topMarkets}
                eventSlug={card.slug}
                eventTitle={card.data?.eventTitle ?? `Highest temperature in ${city.nameEn}`}
                runningClobCaptureIds={runningClobCaptureIds}
                clobCaptureBusyMap={clobCaptureBusyMap}
                buildClobCaptureKey={buildCaptureKey}
                onToggleClobCapture={toggleClobCapture}
              />
              )
            })}
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
