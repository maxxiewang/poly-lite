'use client'

import { useCallback, useEffect, useState } from 'react'

import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '@/app/weatherlist/helpers'
import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from './components/NwpAnalysisPanel'
import { useWeatherCities } from './useWeatherCities'

export type RankedMarket = {
  id: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
}

export type MarketCard = {
  city: City
  slug: string
  href: string
  success: boolean
  error?: string
  data?: {
    topMarkets: RankedMarket[]
  }
}

type WeatherMarketRankingResponse = {
  success: boolean
  cards?: MarketCard[]
  error?: string
  detail?: string
}

export type TomorrowForecastData = {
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

type TomorrowForecastResponse = {
  success: boolean
  runId?: number
  data?: TomorrowForecastData
  error?: string
  detail?: string
}

export type TomorrowTrackedCity = {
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
  data?: TomorrowForecastData
  runId?: number
  error?: string
  detail?: string
}

export type TomorrowHistoryRun = {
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

export type MetarRow = {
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

type NwpAnalysisResponse = {
  success: boolean
  data?: NwpPanelData
  error?: string
  detail?: string
}

export type WeatherTrendData = {
  analysis: {
    metar_weather_analysis: string
    ecmwf_forecast_analysis: string
  }
  analyzedAt: string
  modelName: string
  durationMs: number
}

type WeatherTrendResponse = {
  success: boolean
  data?: WeatherTrendData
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

export function buildCityEventSlug(cityNameEn: string, dateSlug: string) {
  return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${dateSlug}`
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

export function useWeatherAnalysis() {
  const [cards, setCards] = useState<MarketCard[]>([])
  const [error, setError] = useState<string | null>(null)
  const [expandedMap, setExpandedMap] = useState<Record<number, boolean>>({})
  const [refreshingMap, setRefreshingMap] = useState<Record<number, boolean>>({})
  const [tomorrowLoadingMap, setTomorrowLoadingMap] = useState<Record<number, boolean>>({})
  const [tomorrowErrorMap, setTomorrowErrorMap] = useState<Record<number, string | null>>({})
  const [tomorrowDataMap, setTomorrowDataMap] = useState<Record<number, TomorrowForecastData | null>>({})
  const [tomorrowTrackedMap, setTomorrowTrackedMap] = useState<Record<number, TomorrowTrackedCity | null>>({})
  const [tomorrowTrackingLoadingMap, setTomorrowTrackingLoadingMap] = useState<Record<number, boolean>>({})
  const [tomorrowHistoryMap, setTomorrowHistoryMap] = useState<Record<number, TomorrowHistoryRun[]>>({})
  const [metarLoadingMap, setMetarLoadingMap] = useState<Record<number, boolean>>({})
  const [metarErrorMap, setMetarErrorMap] = useState<Record<number, string | null>>({})
  const [metarRowsMap, setMetarRowsMap] = useState<Record<number, MetarRow[] | null>>({})
  const [nwpLoadingMap, setNwpLoadingMap] = useState<Record<number, boolean>>({})
  const [nwpErrorMap, setNwpErrorMap] = useState<Record<number, string | null>>({})
  const [nwpDataMap, setNwpDataMap] = useState<Record<number, NwpPanelData | null>>({})
  const [trendLoadingMap, setTrendLoadingMap] = useState<Record<number, boolean>>({})
  const [trendErrorMap, setTrendErrorMap] = useState<Record<number, string | null>>({})
  const [trendDataMap, setTrendDataMap] = useState<Record<number, WeatherTrendData | null>>({})
  const { cities: fallbackCities } = useWeatherCities()
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks(fallbackCities)
  const visibleCards = fallbackCities.map((city) => city.id)
  const allExpanded = visibleCards.length > 0 && visibleCards.every((id) => expandedMap[id] ?? false)

  const getLoadedCard = useCallback(
    (cityId: number) => cards.find((card) => card.city.id === cityId),
    [cards],
  )

  const getDisplayCard = useCallback(
    (city: City): MarketCard => {
      const loadedCard = getLoadedCard(city.id)
      if (loadedCard) return loadedCard

      const fallbackSlug = todayUrlDate ? buildCityEventSlug(city.nameEn, todayUrlDate) : ''
      return {
        city,
        href: fallbackSlug ? `https://polymarket.com/event/${fallbackSlug}` : '#',
        slug: fallbackSlug,
        success: true,
      }
    },
    [getLoadedCard, todayUrlDate],
  )

  const fetchCityCard = useCallback(async (cityId: number) => {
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
  }, [fallbackCities, todayUrlDate])

  const loadMetarRows = useCallback(async (cityId: number) => {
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
  }, [metarLoadingMap])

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

  const loadTomorrowForecast = useCallback(async (cityId: number) => {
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
  }, [loadTomorrowHistory, tomorrowLoadingMap])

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

  const toggleTomorrowTracking = useCallback(async (cityId: number) => {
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
  }, [loadTomorrowHistory, tomorrowTrackedMap, tomorrowTrackingLoadingMap])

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

  const runTrendAnalysis = useCallback(async (cityId: number) => {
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
  }, [currentDates, currentTimes, fallbackCities, metarRowsMap, nwpDataMap, trendLoadingMap])

  const toggleExpanded = useCallback((cityId: number) => {
    const nextExpanded = !(expandedMap[cityId] ?? false)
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
  }, [expandedMap, fetchCityCard, getLoadedCard, loadMetarRows, metarLoadingMap, metarRowsMap, refreshingMap])

  const setAllExpanded = useCallback((expanded: boolean) => {
    setExpandedMap((current) =>
      fallbackCities.reduce<Record<number, boolean>>((next, city) => {
        next[city.id] = expanded
        return next
      }, { ...current }),
    )

    if (!expanded) return

    fallbackCities.forEach((city) => {
      if (!getLoadedCard(city.id) && !refreshingMap[city.id]) {
        void fetchCityCard(city.id)
      }
      if (!metarRowsMap[city.id] && !metarLoadingMap[city.id]) {
        void loadMetarRows(city.id)
      }
    })
  }, [fallbackCities, fetchCityCard, getLoadedCard, loadMetarRows, metarLoadingMap, metarRowsMap, refreshingMap])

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

  return {
    allExpanded,
    cards,
    cities: fallbackCities,
    currentDates,
    currentTimes,
    error,
    expandedMap,
    fetchCityCard,
    getDisplayCard,
    getLoadedCard,
    loadMetarRows,
    loadNwpAnalysis,
    loadTomorrowForecast,
    metarErrorMap,
    metarLoadingMap,
    metarRowsMap,
    nwpDataMap,
    nwpErrorMap,
    nwpLoadingMap,
    refreshingMap,
    runTrendAnalysis,
    setAllExpanded,
    todayUrlDate,
    toggleExpanded,
    toggleTomorrowTracking,
    tomorrowDataMap,
    tomorrowErrorMap,
    tomorrowHistoryMap,
    tomorrowLoadingMap,
    tomorrowTrackedMap,
    tomorrowTrackingLoadingMap,
    trendDataMap,
    trendErrorMap,
    trendLoadingMap,
  }
}
