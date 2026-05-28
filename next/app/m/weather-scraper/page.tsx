'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import {
  RefreshCw,
  MapPin,
  Clock,
  AlertCircle,
  Bell,
  ExternalLink,
  Power,
  ArrowUpDown,
  Globe,
  ChevronDown,
  ChevronUp,
  Pin,
} from 'lucide-react'
import { Marquee } from '@/components/Marquee'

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

function getPolymarketUrl(cityNameEn: string) {
  const dateSlug = getFormattedDateForUrl()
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
  }
  history: any[]
  lastFetch: number
  tempChanged: boolean
  tempChange: TemperatureChange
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
  metarTempChange: MetarTempChange | null
}

interface WeatherCity {
  id: number
  nameCn: string
  nameEn: string
  airportCode: string
}

export default function MobileWeatherScraperPage() {
  const [stations, setStations] = useState<StationStatus[]>([])
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [refreshInterval, setRefreshInterval] = useState(15)
  const [sortInactiveToBottom, setSortInactiveToBottom] = useState(false)
  const [marqueeItems, setMarqueeItems] = useState<Array<{ id: string; content: string; type: 'up' | 'down' }>>([])
  const [showBatchPanel, setShowBatchPanel] = useState(false)
  const [pinnedIds, setPinnedIds] = useState<Set<number>>(new Set())
  const usedChangeKeysRef = useRef<Set<string>>(new Set())

  const fetchCities = useCallback(async () => {
    const response = await fetch('/api/weather/cities')
    const result = await response.json()
    if (!response.ok || !result.success) throw new Error(result.error || 'Failed to fetch weather cities')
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
      metarTempChange: null,
    }))
    setStations(nextStations)
  }, [])

  const fetchAllData = useCallback(async () => {
    try {
      const response = await fetch('/api/weather/all')
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || 'Failed to fetch weather data')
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
            metarTempChange: (stationData as any)?.metarTempChange ?? null,
          }
        })
      )
    } catch (err) {
      setStations((prev) =>
        prev.map((s) => ({ ...s, error: err instanceof Error ? err.message : 'Unknown error', loading: false }))
      )
    }
  }, [])

  // 监听温度变化，触发跑马灯
  useEffect(() => {
    stations.forEach((station) => {
      const tempChange = station.data?.tempChange
      const isTempUp = tempChange?.direction === 'up'
      if (!isTempUp || tempChange?.from == null || tempChange?.to == null) return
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

    // 独立检测 METAR 升温
    stations.forEach((station) => {
      const metarChange = station.metarTempChange
      if (metarChange?.direction !== 'up' || metarChange.from == null || metarChange.to == null) return
      const metarKey = `${station.code}:metar:${metarChange.from}->${metarChange.to}`
      if (usedChangeKeysRef.current.has(metarKey)) return
      usedChangeKeysRef.current.add(metarKey)
      const metarDiff = (metarChange.to - metarChange.from).toFixed(1)
      setMarqueeItems((prev) => [
        ...prev,
        {
          id: `${station.code}-metar-${Date.now()}-${Math.random()}`,
          content: `[METAR] ${station.name} ${metarChange.from}°C → ${metarChange.to}°C (+${metarDiff})`,
          type: 'up',
        },
      ])
    })
  }, [stations])

  // 启动调度器并初始加载
  useEffect(() => {
    fetch('/api/weather/scheduler?action=start')
      .then(() => console.log('[m/weather-scraper] Scheduler started'))
      .catch((err) => console.error('[m/weather-scraper] Failed to start scheduler:', err))
    fetchCities()
      .then(() => fetchAllData())
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Unknown error'
        setStations((prev) => prev.map((s) => ({ ...s, loading: false, error: message })))
      })
  }, [fetchAllData, fetchCities])

  // 自动刷新
  useEffect(() => {
    if (!autoRefresh) return
    const interval = setInterval(() => fetchAllData(), refreshInterval * 1000)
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
      if (!response.ok || !result.success) throw new Error(result.error || 'Failed to update fetch control')
      setStations((prev) =>
        prev.map((s) =>
          s.id === station.id
            ? { ...s, shouldFetch: newShouldFetch, fetchReason: newShouldFetch ? null : '人工关闭' }
            : s
        )
      )
    } catch (err) {
      alert(err instanceof Error ? err.message : '操作失败')
    }
  }, [])

  const batchToggleFetchControl = useCallback(
    async (region: RegionMode, shouldFetch: boolean) => {
      try {
        const response = await fetch('/api/weather/fetch-control/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ region, shouldFetch, reason: shouldFetch ? null : '批量关闭' }),
        })
        const result = await response.json()
        if (!response.ok || !result.success) throw new Error(result.error || 'Failed to batch update fetch control')
        alert(`${result.data.message}，共${result.data.updatedCount}个城市`)
        fetchAllData()
      } catch (err) {
        alert(err instanceof Error ? err.message : '批量操作失败')
      }
    },
    [fetchAllData]
  )

  const sortedStations = [...stations].sort((a, b) => {
    const aPinned = pinnedIds.has(a.id) ? 1 : 0
    const bPinned = pinnedIds.has(b.id) ? 1 : 0
    if (bPinned !== aPinned) return bPinned - aPinned
    if (!sortInactiveToBottom) return 0
    return Number(b.shouldFetch) - Number(a.shouldFetch)
  })

  return (
    <div className="flex min-h-full w-full flex-col bg-slate-50">
      <Marquee items={marqueeItems} speed={80} />

      {/* 顶部标题栏 */}
      <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base font-semibold text-slate-950">WeatherBot</h1>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSortInactiveToBottom((prev) => !prev)}
              className={`flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg transition-colors ${
                sortInactiveToBottom ? 'bg-purple-600 text-white' : 'bg-gray-100 text-gray-600'
              }`}
            >
              <ArrowUpDown className="w-3 h-3" />
              整理
            </button>
            <button
              onClick={() => setShowBatchPanel((p) => !p)}
              className={`flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg transition-colors ${
                showBatchPanel ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'
              }`}
            >
              <Globe className="w-3 h-3" />
              批量
              {showBatchPanel ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
            <button
              onClick={() => fetchAllData()}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs bg-blue-600 text-white rounded-lg"
            >
              <RefreshCw className="w-3 h-3" />
              刷新
            </button>
          </div>
        </div>

        {/* 批量操作面板（可折叠） */}
        {showBatchPanel && (
          <div className="mt-3 pt-3 border-t border-slate-100">
            <div className="grid grid-cols-2 gap-2">
              {REGION_OPTIONS.filter((o) => o.value !== 'all').map((option) => (
                <div key={option.value} className="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2">
                  <span className="text-xs text-gray-700 font-medium">{option.label}</span>
                  <div className="flex gap-1">
                    <button
                      onClick={() => batchToggleFetchControl(option.value, false)}
                      className="px-2 py-1 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-l active:bg-red-100"
                    >
                      关
                    </button>
                    <button
                      onClick={() => batchToggleFetchControl(option.value, true)}
                      className="px-2 py-1 text-xs font-medium bg-green-50 text-green-600 border border-green-200 rounded-r border-l-0 active:bg-green-100"
                    >
                      开
                    </button>
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2 col-span-2">
                <span className="text-xs text-gray-700 font-medium">全部</span>
                <div className="flex gap-1">
                  <button
                    onClick={() => batchToggleFetchControl('all', false)}
                    className="px-2 py-1 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-l active:bg-red-100"
                  >
                    关闭全部
                  </button>
                  <button
                    onClick={() => batchToggleFetchControl('all', true)}
                    className="px-2 py-1 text-xs font-medium bg-green-50 text-green-600 border border-green-200 rounded-r border-l-0 active:bg-green-100"
                  >
                    开启全部
                  </button>
                </div>
              </div>
            </div>

            {/* 自动刷新设置 */}
            <div className="flex items-center gap-3 mt-2 pt-2 border-t border-slate-100">
              <label className="flex items-center gap-2 text-xs text-gray-600">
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
                  className="text-xs border rounded px-2 py-1"
                >
                  <option value={5}>5秒</option>
                  <option value={10}>10秒</option>
                  <option value={15}>15秒</option>
                  <option value={30}>30秒</option>
                </select>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 卡片列表 */}
      <div className="flex-1 px-3 py-3 space-y-3">
        {sortedStations.map((station) => {
          const tempDirection = station.data?.tempChange?.direction
          const isTempUp = tempDirection === 'up'
          const isTempDown = tempDirection === 'down'
          const hasTempChange = isTempUp || isTempDown

          return (
            <div
              key={station.code}
              className={`rounded-xl border-2 overflow-hidden transition-all duration-500 bg-white ${
                isTempUp ? 'border-red-500 shadow-red-200 shadow-lg animate-pulse' : 'border-gray-200 shadow-sm'
              }`}
            >
              {/* 卡片头部 */}
              <div
                className={`px-3 py-2.5 border-b flex items-center justify-between ${
                  isTempUp ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'
                }`}
              >
                <a
                  href={getPolymarketUrl(station.nameEn)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 min-w-0"
                >
                  <MapPin className={`w-4 h-4 flex-shrink-0 ${isTempUp ? 'text-red-600' : 'text-gray-500'}`} />
                  <span className={`font-semibold text-sm truncate ${isTempUp ? 'text-red-900' : 'text-gray-900'}`}>
                    {station.name}
                    <span className="text-xs font-normal text-gray-400 ml-1">{station.code}</span>
                  </span>
                  <ExternalLink className="w-3 h-3 text-gray-400 flex-shrink-0" />
                </a>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {hasTempChange && (
                    <span
                      className={`flex items-center gap-0.5 px-1.5 py-0.5 text-white text-xs font-bold rounded-full ${
                        isTempUp ? 'bg-red-600 animate-bounce' : 'bg-yellow-600'
                      }`}
                    >
                      <Bell className="w-3 h-3" />
                      {isTempUp ? '↑' : '↓'}
                    </span>
                  )}
                  <button
                    onClick={() =>
                      setPinnedIds((prev) => {
                        const next = new Set(prev)
                        next.has(station.id) ? next.delete(station.id) : next.add(station.id)
                        return next
                      })
                    }
                    className={`flex items-center justify-center w-6 h-6 rounded-full border transition-colors ${
                      pinnedIds.has(station.id)
                        ? 'bg-amber-400 border-amber-400 text-white'
                        : 'bg-white border-gray-300 text-gray-400'
                    }`}
                  >
                    <Pin className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => toggleFetchControl(station)}
                    className={`flex items-center gap-0.5 px-2 py-0.5 rounded-full text-xs font-bold transition-colors ${
                      station.shouldFetch ? 'bg-green-600 text-white' : 'bg-gray-500 text-white'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    {station.shouldFetch ? '抓取' : '关闭'}
                  </button>
                </div>
              </div>

              {/* 卡片内容 */}
              <div className="px-3 py-3">
                {station.loading ? (
                  <div className="flex items-center justify-center py-5">
                    <RefreshCw className="w-5 h-5 text-blue-600 animate-spin" />
                    <span className="ml-2 text-sm text-gray-600">加载中...</span>
                  </div>
                ) : station.error ? (
                  <div className="flex items-start gap-2 py-3 text-red-600">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <p className="text-xs">{station.error}</p>
                  </div>
                ) : station.data ? (
                  <div className="space-y-2">
                    {!station.shouldFetch && station.fetchReason && (
                      <div className="px-2 py-1.5 bg-gray-100 border border-gray-300 rounded-lg text-xs text-gray-700">
                        原因: {station.fetchReason}
                      </div>
                    )}
                    {/* 温度主显示 */}
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-gray-500">当前温度</span>
                      <div className="flex items-center gap-1.5">
                        {isTempDown && (
                          <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 text-xs font-bold rounded-full">
                            ↓ 下降
                          </span>
                        )}
                        <span
                          className={`text-2xl font-bold transition-colors duration-500 ${
                            isTempUp ? 'text-red-600' : isTempDown ? 'text-blue-600' : 'text-gray-900'
                          }`}
                        >
                          {station.data.current.tempCurrent}°C
                        </span>
                        <span className="text-xs text-gray-400">({station.data.current.tempCurrentF}°F)</span>
                      </div>
                    </div>
                    {/* 今日最高 */}
                    <div className="flex items-center justify-between pt-1.5 border-t border-gray-100">
                      <span className="text-sm text-gray-500">今日最高</span>
                      <div>
                        <span className="text-base font-semibold text-orange-600">
                          {station.data.current.tempMax}°C
                        </span>
                        <span className="text-xs text-gray-400 ml-1">({station.data.current.tempMaxF}°F)</span>
                      </div>
                    </div>
                    {/* 时间信息 */}
                    <div className="pt-1.5 border-t border-gray-100">
                      <div className="flex items-center gap-1 text-xs text-gray-400">
                        <Clock className="w-3 h-3 flex-shrink-0" />
                        <span className="truncate">
                          观测: {formatTime(station.data.current.observationTime)} | 抓取:{' '}
                          {formatTime(station.data.current.fetchedAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : !station.shouldFetch ? (
                  <div className="text-center py-5 text-gray-500 text-sm">
                    {station.fetchReason ? <span>原因: {station.fetchReason}</span> : <span>今日已停止抓取</span>}
                  </div>
                ) : (
                  <div className="text-center py-5 text-gray-500 text-sm">暂无数据</div>
                )}
              </div>
            </div>
          )
        })}

        {stations.length === 0 && (
          <div className="flex h-40 items-center justify-center text-sm text-slate-500">
            <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
            加载中...
          </div>
        )}

        {/* 数据说明 */}
        <div className="mt-2 p-3 bg-blue-50 rounded-xl border border-blue-200 text-xs text-blue-800 space-y-1">
          <p className="font-medium text-blue-900 mb-1">数据说明</p>
          <p>• 后端每15秒主动抓取 Wunderground 数据</p>
          <p>• 温度升高：红色警报+闪烁；温度降低：黄色提示</p>
          <p>• 今日最高温度统计从早上7点开始</p>
        </div>
      </div>
    </div>
  )
}
