'use client'

import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { RefreshCw, MapPin, Clock, AlertCircle, Bell, ExternalLink, Power, ArrowUpDown, Globe, LineChart, Thermometer, BarChart3, Database, X } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'
import { Marquee } from '@/components/Marquee'
import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { WeatherEvidenceDialog } from '@/app/weather-market/components/WeatherEvidenceDialog'
import { TopMarketsDialog } from './components/TopMarketsDialog'

type RegionMode = 'asia' | 'europe' | 'americas' | 'other' | 'all'

const REGION_OPTIONS: Array<{ value: RegionMode; label: string }> = [
  { value: 'asia', label: '亚洲' },
  { value: 'europe', label: '欧洲' },
  { value: 'americas', label: '美洲' },
  { value: 'other', label: '其他' },
  { value: 'all', label: '全部' },
]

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

function buildCityEventSlug(cityNameEn: string, dateSlug: string) {
  return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${dateSlug}`
}

function getPolymarketUrl(cityNameEn: string, timezone?: string) {
  let year: number, month: number, day: number
  
  if (timezone) {
    try {
      const now = new Date()
      const localHour = parseInt(
        new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          hour: 'numeric',
          hour12: false,
        }).format(now),
        10
      )
      
      const localDateStr = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(now)
      
      const [y, m, d] = localDateStr.split('-').map(Number)
      year = y
      month = m - 1
      day = d
      
      if (localHour >= 0 && localHour < 6) {
        const prevDay = new Date(y, m - 1, d - 1)
        year = prevDay.getFullYear()
        month = prevDay.getMonth()
        day = prevDay.getDate()
      }
    } catch (e) {
      console.warn(`[getPolymarketUrl] Failed to get local time for timezone ${timezone}:`, e)
      const now = new Date()
      year = now.getFullYear()
      month = now.getMonth()
      day = now.getDate()
    }
  } else {
    const now = new Date()
    year = now.getFullYear()
    month = now.getMonth()
    day = now.getDate()
  }
  
  const months = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ]
  const dateSlug = `${months[month]}-${day}-${year}`
  const eventSlug = buildCityEventSlug(cityNameEn, dateSlug)
  return `https://polymarket.com/event/${eventSlug}`
}

interface TemperatureChange {
  changed: boolean
  direction: 'up' | 'down' | null
  from: number | null
  to: number | null
}

interface MetarTempChange {
  changed: boolean
  direction: 'up' | null
  from: number | null
  to: number | null
}

interface PwsObservation {
  stationId: string
  obsTimeLocal: string | null
  temp: number | null
  tempC: number | null
  humidity: number | null
  lat: number | null
  lon: number | null
  qcStatus: number
}

interface MetarData {
  station: string
  rawMetar: string
  temperature: number | null
  observationTime: string | null
  observationTimeUtc: string | null
  source: string
  fetchedAt: string
}

interface WeatherData {
  current: {
    station: string
    location: string
    date: string
    tempCurrent: number | null
    tempCurrentF: number | null
    tempMax: number | null
    tempMaxF: number | null
    tempMax24h: number | null
    observationTime: string | null
    source: string
    fetchedAt: string
    pwsStations?: PwsObservation[]
    pwsAvgTemp?: number | null
    pwsAvgTempC?: number | null
  }
  history: any[]
  lastFetch: number
  tempChanged: boolean
  tempChange: TemperatureChange
  metar?: MetarData | null
  metarTempChange?: MetarTempChange
}

interface WeatherApiItem extends Partial<WeatherData> {
  station: string
  fetchControl?: {
    shouldFetch: boolean
    reason: string | null
  } | null
}

interface StationStatus {
  id: number
  code: string
  name: string
  nameEn: string
  data: WeatherData | null
  shouldFetch: boolean
  fetchReason: string | null
  loading: boolean
  error: string | null
}

interface WeatherCity {
  id: number
  nameCn: string
  nameEn: string
  airportCode: string
}

interface GeovisObservation {
  id: number
  cityKey: string
  source: string
  tempC: number | null
  rhPct: number | null
  pressureHpa: number | null
  weatherCode: string | null
  weatherText: string | null
  windDesc: string | null
  windSpeedDesc: string | null
  createdAt: string
  createdAtMs: number | null
}

export default function WeatherScraperPage() {
  const [stations, setStations] = useState<StationStatus[]>([])
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [refreshInterval, setRefreshInterval] = useState(15)
  const [lastUpdate, setLastUpdate] = useState<number>(Date.now())
  const [sortInactiveToBottom, setSortInactiveToBottom] = useState(false)
  const [marqueeItems, setMarqueeItems] = useState<Array<{ id: string; content: string; type: 'up' | 'down' }>>([])
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [topMarketsCity, setTopMarketsCity] = useState<City | null>(null)
  const [clockNow, setClockNow] = useState(() => new Date())
  const [pwsPopupStation, setPwsPopupStation] = useState<string | null>(null)
  const [observationCity, setObservationCity] = useState<StationStatus | null>(null)
  const [observations, setObservations] = useState<GeovisObservation[]>([])
  const [observationsLoading, setObservationsLoading] = useState(false)
  const [observationsError, setObservationsError] = useState<string | null>(null)
  const [observationsDate, setObservationsDate] = useState<string | null>(null)
  const usedChangeKeysRef = useRef<Set<string>>(new Set())

  const cityByCode = useMemo(() => {
    const map = new Map<string, City>()
    for (const city of cities) {
      if (city.airportCode) map.set(city.airportCode, city)
    }
    return map
  }, [])

  const fetchCities = useCallback(async () => {
    const response = await fetch('/api/weather/cities')
    const result = await response.json()

    if (!response.ok || !result.success) {
      throw new Error(result.error || 'Failed to fetch weather cities')
    }

    const nextStations = (result.data as WeatherCity[]).map((city) => ({
      id: city.id,
      code: city.airportCode,
      name: city.nameCn || city.nameEn,
      nameEn: city.nameEn,
      data: null,
      shouldFetch: true,
      fetchReason: null,
      loading: true,
      error: null,
    }))

    setStations(nextStations)
  }, [])

  const fetchAllData = useCallback(async () => {
    try {
      const response = await fetch('/api/weather/all')
      const result = await response.json()

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to fetch weather data')
      }

      setStations((prev) =>
        prev.map((station) => {
          const stationData = (result.data as WeatherApiItem[]).find((d) => d.station === station.code)
          return {
            ...station,
            data: stationData?.current ? (stationData as WeatherData) : null,
            shouldFetch: stationData?.fetchControl ? stationData.fetchControl.shouldFetch : true,
            fetchReason: stationData?.fetchControl?.reason ?? null,
            loading: false,
            error: null,
          }
        })
      )

      setLastUpdate(Date.now())
    } catch (err) {
      setStations((prev) =>
        prev.map((s) => ({
          ...s,
          error: err instanceof Error ? err.message : 'Unknown error',
          loading: false,
        }))
      )
    }
  }, [])

  // 监听 stations 变化，跟 CARD 一样的 isTempUp 条件触发跑马灯
  useEffect(() => {
    stations.forEach((station) => {
      const tempChange = station.data?.tempChange
      const isTempUp = tempChange?.direction === 'up'
      if (
        !isTempUp ||
        tempChange?.from === null ||
        tempChange?.from === undefined ||
        tempChange?.to === null ||
        tempChange?.to === undefined
      )
        return
      const changeKey = `${station.code}:${tempChange.from}->${tempChange.to}`
      if (usedChangeKeysRef.current.has(changeKey)) return
      usedChangeKeysRef.current.add(changeKey)
      const diff = (tempChange.to - tempChange.from).toFixed(1)
      setMarqueeItems((prev) => [
        ...prev,
        {
          id: `${station.code}-${Date.now()}-${Math.random()}`,
          content: `${station.name} ${tempChange.from}°C → ${tempChange.to}°C (+${diff})`,
          type: 'up',
        },
      ])
    })
  }, [stations])

  // 启动调度器并初始加载
  useEffect(() => {
    // 启动后端调度器
    fetch('/api/weather/scheduler?action=start')
      .then(() => console.log('[weather-scraper] Scheduler started'))
      .catch((err) => console.error('[weather-scraper] Failed to start scheduler:', err))

    fetchCities()
      .then(() => fetchAllData())
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Unknown error'
        setStations((prev) => prev.map((station) => ({ ...station, loading: false, error: message })))
      })
  }, [fetchAllData, fetchCities])

  // 自动刷新
  useEffect(() => {
    if (!autoRefresh) return

    const interval = setInterval(() => {
      fetchAllData()
    }, refreshInterval * 1000)

    return () => clearInterval(interval)
  }, [autoRefresh, refreshInterval, fetchAllData])

  const formatTime = (timestamp: number | string | null) => {
    if (!timestamp) return '-'
    const date = typeof timestamp === 'number' ? new Date(timestamp) : new Date(timestamp)
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  const formatTimeOnly = (timestamp: number | string | null) => {
    if (!timestamp) return '-'
    const date = typeof timestamp === 'number' ? new Date(timestamp) : new Date(timestamp)
    return date.toLocaleString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  const formatHourMinute = (timestamp: number | string | null) => {
    if (!timestamp) return '-'
    const date = typeof timestamp === 'number' ? new Date(timestamp) : new Date(timestamp)
    return date.toLocaleString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const formatRelativeTime = (timestampMs: number | null) => {
    if (!timestampMs) return '-'
    const diffSeconds = Math.max(0, Math.floor((clockNow.getTime() - timestampMs) / 1000))
    if (diffSeconds < 60) return `${diffSeconds}秒前`
    const diffMinutes = Math.floor(diffSeconds / 60)
    if (diffMinutes < 60) return `${diffMinutes}分钟前`
    const diffHours = Math.floor(diffMinutes / 60)
    if (diffHours < 24) return `${diffHours}小时前`
    return `${Math.floor(diffHours / 24)}天前`
  }

  const formatObservationTime = (timestampMs: number | null, fallback: string) => {
    if (!timestampMs) return fallback || '-'
    return new Date(timestampMs).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  const getLocalDateForCity = (timeZone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())

  const openObservations = useCallback(async (station: StationStatus) => {
    const matchedCity = cityByCode.get(station.code)
    const localDate = getLocalDateForCity(matchedCity?.timezone || 'Asia/Shanghai')

    setObservationCity(station)
    setObservations([])
    setObservationsError(null)
    setObservationsDate(localDate)
    setObservationsLoading(true)

    try {
      const params = new URLSearchParams({
        cityKey: station.code,
        date: localDate,
        limit: '24',
      })
      const response = await fetch(`/api/weather/observations?${params.toString()}`)
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to fetch observations')
      }
      setObservations(result.data as GeovisObservation[])
    } catch (err) {
      setObservationsError(err instanceof Error ? err.message : '获取观测数据失败')
    } finally {
      setObservationsLoading(false)
    }
  }, [cityByCode])

  useEffect(() => {
    const interval = setInterval(() => setClockNow(new Date()), 1000)
    return () => clearInterval(interval)
  }, [])

  const formatCityClock = (timeZone: string, date: Date) =>
    new Intl.DateTimeFormat('zh-CN', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date)

  const toggleFetchControl = useCallback(async (station: StationStatus) => {
    const newShouldFetch = !station.shouldFetch
    try {
      const response = await fetch('/api/weather/fetch-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityId: station.id,
          shouldFetch: newShouldFetch,
          reason: newShouldFetch ? null : '人工关闭',
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to update fetch control')
      }
      setStations((prev) =>
        prev.map((s) =>
          s.id === station.id
            ? { ...s, shouldFetch: newShouldFetch, fetchReason: newShouldFetch ? null : '人工关闭' }
            : s
        )
      )
    } catch (err) {
      console.error('[weather-scraper] Failed to toggle fetch control:', err)
      alert(err instanceof Error ? err.message : '操作失败')
    }
  }, [])

  const batchToggleFetchControl = useCallback(
    async (region: RegionMode, shouldFetch: boolean) => {
      try {
        const response = await fetch('/api/weather/fetch-control/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            region,
            shouldFetch,
            reason: shouldFetch ? null : '批量关闭',
          }),
        })
        const result = await response.json()
        if (!response.ok || !result.success) {
          throw new Error(result.error || 'Failed to batch update fetch control')
        }
        alert(`${result.data.message}，共${result.data.updatedCount}个城市`)
        fetchAllData()
      } catch (err) {
        console.error('[weather-scraper] Failed to batch toggle fetch control:', err)
        alert(err instanceof Error ? err.message : '批量操作失败')
      }
    },
    [fetchAllData]
  )

  return (
    <PCLayout>
      <div className="p-6">
        {/* 跑马灯 - 温度变化通知 */}
        <Marquee items={marqueeItems} speed={80} />

        {/* 标题栏 */}
        <div className="flex items-center gap-4 mb-6 mt-4 whitespace-nowrap">
          <h1 className="text-2xl font-bold text-gray-900">WeatherBot</h1>
          <div className="flex items-center gap-4 flex-1 justify-end overflow-x-auto">
            {/* 批量操作按钮组 */}
            <div className="flex items-center gap-2 border border-gray-200 rounded-lg px-3 py-1.5 bg-gray-50 whitespace-nowrap">
              <Globe className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
              <span className="text-xs text-gray-400 font-medium mr-1">批量</span>
              {REGION_OPTIONS.filter((o) => o.value !== 'all').map((option) => (
                <div key={option.value} className="flex items-center gap-0.5">
                  <span className="text-xs text-gray-600 font-medium px-1">{option.label}</span>
                  <button
                    onClick={() => batchToggleFetchControl(option.value, false)}
                    className="px-1.5 py-0.5 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-l hover:bg-red-100 transition-colors"
                    title={`关闭${option.label}所有城市抓取`}
                  >
                    关
                  </button>
                  <button
                    onClick={() => batchToggleFetchControl(option.value, true)}
                    className="px-1.5 py-0.5 text-xs font-medium bg-green-50 text-green-600 border border-green-200 rounded-r hover:bg-green-100 transition-colors border-l-0"
                    title={`开启${option.label}所有城市抓取`}
                  >
                    开
                  </button>
                </div>
              ))}
              <div className="w-px h-4 bg-gray-300 mx-1" />
              <div className="flex items-center gap-0.5">
                <span className="text-xs text-gray-600 font-medium px-1">全部</span>
                <button
                  onClick={() => batchToggleFetchControl('all', false)}
                  className="px-1.5 py-0.5 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-l hover:bg-red-100 transition-colors"
                  title="关闭所有城市抓取"
                >
                  关
                </button>
                <button
                  onClick={() => batchToggleFetchControl('all', true)}
                  className="px-1.5 py-0.5 text-xs font-medium bg-green-50 text-green-600 border border-green-200 rounded-r hover:bg-green-100 transition-colors border-l-0"
                  title="开启所有城市抓取"
                >
                  开
                </button>
              </div>
            </div>
            {/* 自动刷新设置 */}
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm text-gray-600">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                  className="rounded border-gray-300"
                />
                自动刷新
              </label>
              {autoRefresh && (
                <select
                  value={refreshInterval}
                  onChange={(e) => setRefreshInterval(Number(e.target.value))}
                  className="text-sm border rounded px-2 py-1"
                >
                  <option value={5}>5秒</option>
                  <option value={10}>10秒</option>
                  <option value={15}>15秒</option>
                  <option value={30}>30秒</option>
                </select>
              )}
            </div>
            <button
              onClick={() => setSortInactiveToBottom((prev) => !prev)}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md transition-colors ${
                sortInactiveToBottom
                  ? 'bg-purple-600 text-white hover:bg-purple-700'
                  : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
              }`}
            >
              <ArrowUpDown className="w-3 h-3" />
              {sortInactiveToBottom ? '已整理' : '整理'}
            </button>
            <button
              onClick={fetchAllData}
              className="flex items-center gap-1.5 px-2.5 py-1 text-xs bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              立即刷新
            </button>
          </div>
        </div>

        {/* 机场卡片网格 */}
        <div className="grid grid-cols-4 gap-6">
          {[...stations]
            .sort((a, b) => {
              if (!sortInactiveToBottom) return 0
              return Number(b.shouldFetch) - Number(a.shouldFetch)
            })
            .map((station) => {
              const tempDirection = station.data?.tempChange?.direction
              const isTempUp = tempDirection === 'up'
              const isTempDown = tempDirection === 'down'
              const hasTempChange = isTempUp || isTempDown
              const matchedCity = cityByCode.get(station.code)
              const isChinaCity = matchedCity?.country === '中国'

              return (
                <div
                  key={station.code}
                  className={`rounded-xl shadow-sm border-2 overflow-hidden transition-all duration-500 ${
                    isTempUp ? 'border-red-500 shadow-red-200 shadow-lg animate-pulse' : 'border-gray-200'
                  }`}
                >
                  {/* 卡片头部 */}
                  <div
                    className={`relative px-4 py-3 border-b flex items-center justify-between ${
                      isTempUp ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'
                    }`}
                  >
                    <a
                      href={getPolymarketUrl(station.nameEn, cityByCode.get(station.code)?.timezone)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 group"
                      title="打开 Polymarket"
                    >
                      <MapPin className={`w-4 h-4 ${isTempUp ? 'text-red-600' : 'text-gray-500'}`} />
                      <span
                        className={`font-semibold group-hover:text-blue-600 group-hover:underline ${
                          isTempUp ? 'text-red-900' : 'text-gray-900'
                        }`}
                      >
                        {station.name}
                        {station.code}
                      </span>
                      <ExternalLink className="w-3 h-3 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </a>
                    <div className="flex items-center gap-2">
                      {hasTempChange && (
                        <span
                          className={`flex items-center gap-1 px-2 py-0.5 text-white text-xs font-bold rounded-full ${
                            isTempUp ? 'bg-red-600 animate-bounce' : 'bg-yellow-600'
                          }`}
                        >
                          <Bell className="w-3 h-3" />
                          {isTempUp ? '温度上升' : '温度下降'}
                        </span>
                      )}
                      {!station.shouldFetch && station.fetchReason && (
                        <span className="px-2 py-0.5 bg-gray-700 text-white text-xs font-bold rounded-full">
                          原因: {station.fetchReason}
                        </span>
                      )}
                      <button
                        onClick={() => {
                          if (matchedCity) setEvidenceCity(matchedCity)
                        }}
                        className="flex items-center justify-center w-6 h-6 rounded-md text-teal-600 hover:bg-teal-50 transition-colors"
                        title="机场实况与模型温度曲线"
                      >
                        <LineChart className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          if (matchedCity) setTopMarketsCity(matchedCity)
                        }}
                        className="flex items-center justify-center w-6 h-6 rounded-md text-blue-600 hover:bg-blue-50 transition-colors"
                        title="查看 Polymarket 活跃市场 Top3"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                      </button>
                      {isChinaCity && (
                        <button
                          onClick={() => openObservations(station)}
                          className="flex items-center justify-center w-6 h-6 rounded-md text-slate-600 hover:bg-slate-100 transition-colors"
                          title="查看 GEOVIS 入库观测"
                        >
                          <Database className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {station.data?.current?.pwsStations && station.data.current.pwsStations.length > 0 && (
                        <button
                          onClick={() => setPwsPopupStation(pwsPopupStation === station.code ? null : station.code)}
                          className={`flex items-center justify-center w-6 h-6 rounded-md transition-colors ${
                            pwsPopupStation === station.code
                              ? 'bg-orange-100 text-orange-600'
                              : 'text-orange-500 hover:bg-orange-50'
                          }`}
                          title={`PWS 站点数据 (${station.data.current.pwsStations.length}个)`}
                        >
                          <Thermometer className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {pwsPopupStation === station.code && station.data?.current?.pwsStations && (
                        <div className="absolute top-full left-0 mt-1 z-50 bg-white border border-gray-200 rounded-lg shadow-lg p-3 min-w-[200px]">
                          <div className="text-xs font-semibold text-gray-700 mb-2 flex items-center justify-between">
                            <span>PWS 站点 ({station.data.current.pwsStations.length}个)</span>
                            {station.data.current.pwsAvgTempC !== null && (
                              <span className="text-orange-600">平均: {station.data.current.pwsAvgTempC}°C</span>
                            )}
                          </div>
                          <div className="space-y-1 max-h-[200px] overflow-y-auto">
                            {station.data.current.pwsStations.map((pws) => (
                              <div key={pws.stationId} className="flex items-center justify-between text-xs py-1 px-2 bg-gray-50 rounded">
                                <span className="font-mono text-gray-600">{pws.stationId}</span>
                                <span className="font-semibold text-gray-900">{pws.tempC}°C</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      <button
                        onClick={() => toggleFetchControl(station)}
                        className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold transition-colors ${
                          station.shouldFetch
                            ? 'bg-green-600 text-white hover:bg-green-700'
                            : 'bg-gray-500 text-white hover:bg-gray-600'
                        }`}
                        title={station.shouldFetch ? '点击关闭抓取' : '点击开启抓取'}
                      >
                        <Power className="w-3 h-3" />
                        {station.shouldFetch ? '抓取中' : '已关闭'}
                      </button>
                    </div>
                  </div>

                  {/* 卡片内容 */}
                  <div className="p-4">
                    {station.loading ? (
                      <div className="flex items-center justify-center py-8">
                        <RefreshCw className="w-6 h-6 text-blue-600 animate-spin" />
                        <span className="ml-2 text-gray-600">加载中...</span>
                      </div>
                    ) : station.error ? (
                      <div className="flex items-start gap-2 py-4 text-red-600">
                        <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                        <div>
                          <p className="font-medium">获取失败</p>
                          <p className="text-sm text-red-500">{station.error}</p>
                        </div>
                      </div>
                    ) : station.data ? (
                      <div className="space-y-4">
                        {!station.shouldFetch && station.fetchReason ? (
                          <div className="p-3 bg-gray-100 border border-gray-300 rounded-lg text-sm text-gray-700">
                            原因: {station.fetchReason}
                          </div>
                        ) : null}

                        {/* 当前温度 */}
                        <div className="flex items-center justify-between">
                          <span className="text-gray-600">当前温度</span>
                          <div className="text-right flex items-center gap-2">
                            {isTempDown && (
                              <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-xs font-bold rounded-full">
                                ↓ 下降
                              </span>
                            )}
                            <span
                              className={`text-3xl font-bold transition-colors duration-500 ${
                                isTempUp ? 'text-red-600' : isTempDown ? 'text-blue-600' : 'text-gray-900'
                              }`}
                            >
                              {station.data.current.tempCurrent}°C
                            </span>
                            <span className="text-sm text-gray-500">({station.data.current.tempCurrentF}°F)</span>
                          </div>
                        </div>

                        {/* METAR 数据 */}
                        {station.data.metar && (
                          <div className="flex items-center justify-between py-2 border-t border-gray-100">
                            <span className="text-gray-600">METAR温度</span>
                            <div className="text-right flex items-center gap-2">
                              {station.data.metarTempChange?.changed && (
                                <span className="px-1.5 py-0.5 bg-red-100 text-red-600 text-xs font-bold rounded">
                                  ↑ +{(station.data.metarTempChange.to ?? 0) - (station.data.metarTempChange.from ?? 0)}
                                </span>
                              )}
                              <span className="text-lg font-semibold text-indigo-600">
                                {station.data.metar.temperature}°C
                              </span>
                              <span className="text-sm text-gray-500 ml-1">
                                {station.data.metar.observationTime ? formatHourMinute(station.data.metar.observationTime) : ''}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* 今日最高 */}
                        <div className="flex items-center justify-between py-2 border-t border-gray-100">
                          <span className="text-gray-600">今日最高</span>
                          <div className="text-right">
                            <span className="text-lg font-semibold text-orange-600">
                              {station.data.current.tempMax}°C
                            </span>
                            <span className="text-sm text-gray-500 ml-1">({station.data.current.tempMaxF}°F)</span>
                          </div>
                        </div>

                        {/* 观测时间与抓取时间 */}
                        <div className="pt-3 border-t border-gray-100">
                          <div className="flex items-center gap-1 text-xs text-gray-500">
                            <Clock className="w-3 h-3" />
                            <span>
                              观测: {formatTime(station.data.current.observationTime)} | 抓取:{' '}
                              {formatTimeOnly(station.data.current.fetchedAt)}
                              {(() => { const c = cityByCode.get(station.code); return c ? ` | 当地: ${formatCityClock(c.timezone, clockNow)}` : '' })()}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : !station.shouldFetch ? (
                      <div className="text-center py-8 text-gray-500 space-y-2">
                        {station.fetchReason ? (
                          <div className="text-sm text-gray-600">原因: {station.fetchReason}</div>
                        ) : (
                          <div>今日已停止抓取</div>
                        )}
                      </div>
                    ) : (
                      <div className="text-center py-8 text-gray-500">暂无数据</div>
                    )}
                  </div>
                </div>
              )
            })}
        </div>

        {/* 说明 */}
        <div className="mt-8 p-4 bg-blue-50 rounded-lg border border-blue-200">
          <h3 className="font-medium text-blue-900 mb-2">数据说明</h3>
          <ul className="text-sm text-blue-800 space-y-1">
            <li>• 后端每15秒主动抓取Wunderground数据</li>
            <li>• 同时抓取NOAA METAR报文数据（显示为紫色METAR标签）</li>
            <li>• 温度升高：红色警报+闪烁+放大；温度降低：黄色提示</li>
            <li>• 保留最近10条历史记录用于对比</li>
            <li>• 今日最高温度统计从今天早上7点开始</li>
          </ul>
        </div>
      </div>

      <WeatherEvidenceDialog city={evidenceCity} onClose={() => setEvidenceCity(null)} />
      <TopMarketsDialog city={topMarketsCity} onClose={() => setTopMarketsCity(null)} />
      {observationCity && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-4xl overflow-hidden rounded-lg bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                  <Database className="h-4 w-4 text-slate-600" />
                  <span>
                    {observationCity.name}
                    {observationCity.code} GEOVIS观测
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-gray-500">
                  查询日期: {observationsDate || '-'}，按中国本地日过滤，时间列相对当前时间实时计算
                </div>
              </div>
              <button
                onClick={() => setObservationCity(null)}
                className="flex h-8 w-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                title="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-auto p-4">
              {observationsLoading ? (
                <div className="flex items-center justify-center py-12 text-sm text-gray-600">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-blue-600" />
                  加载观测数据...
                </div>
              ) : observationsError ? (
                <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  <span>{observationsError}</span>
                </div>
              ) : observations.length ? (
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs font-semibold text-gray-500">
                      <th className="px-3 py-2">相对时间</th>
                      <th className="px-3 py-2">入库时间</th>
                      <th className="px-3 py-2 text-right">温度</th>
                      <th className="px-3 py-2 text-right">湿度</th>
                      <th className="px-3 py-2 text-right">气压</th>
                      <th className="px-3 py-2">天气</th>
                      <th className="px-3 py-2">风</th>
                    </tr>
                  </thead>
                  <tbody>
                    {observations.map((row) => (
                      <tr key={row.id} className="border-b border-gray-100 text-gray-700 last:border-0">
                        <td className="whitespace-nowrap px-3 py-2 font-medium text-gray-900">
                          {formatRelativeTime(row.createdAtMs)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-500">
                          {formatObservationTime(row.createdAtMs, row.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-orange-600">
                          {row.tempC == null ? '-' : `${row.tempC}°C`}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          {row.rhPct == null ? '-' : `${row.rhPct}%`}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          {row.pressureHpa == null ? '-' : `${row.pressureHpa} hPa`}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-col">
                            <span>{row.weatherText || '-'}</span>
                            {row.weatherCode ? <span className="text-xs text-gray-400">code {row.weatherCode}</span> : null}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          {[row.windDesc, row.windSpeedDesc].filter(Boolean).join(' ') || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="py-12 text-center text-sm text-gray-500">暂无入库观测数据</div>
              )}
            </div>
          </div>
        </div>
      )}
    </PCLayout>
  )
}
