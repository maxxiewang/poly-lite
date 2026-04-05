'use client'

import { useState } from 'react'

function getFormattedDateForUrl(): string {
  const now = new Date()
  const months = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ]
  const month = months[now.getMonth()]
  const day = now.getDate()
  const year = now.getFullYear()
  return `${month}-${day}-${year}`
}

interface WeatherData {
  stationId: string
  latestTemp: number
  latestTime: string
  actualMax: number
  wuMax: number
  ecmwfBaseline: number | null
  ecmwfMax: number | null
  ecmwfMaxTime: string | null
  ecmwfBias: number
  ironBottom: number
  ironTop: number
  predictedMax: number
  settlementCenter: number
  bracketLow: number
  bracketHigh: number
  safetyMargin: number
  riskLevel: 'RED' | 'YELLOW' | 'GREEN'
  riskMessage: string
  tradingStatus: 'VETO' | 'LOCKED' | 'OBSERVATION' | 'WARNING' | 'CLEAR'
  tradingInstruction: string
  solarAltitude: number
  sentinelMessage: string
  dataStale: boolean
  dataAgeMinutes: number
  fallbackUsed: boolean
  fallbackSource?: string
  recentMetars: Array<{ time: string; temp: number; raw: string }>
  stationReadings: Array<{ icao: string; temp: number; source: string }>
}

interface ApiResponse {
  success: boolean
  data: WeatherData
}

const RiskBadge = ({ level, status }: { level: string; status: string }) => {
  const configs: Record<string, { bg: string; text: string; icon: string }> = {
    RED: { bg: 'bg-red-500', text: 'text-white', icon: '🔴' },
    YELLOW: { bg: 'bg-yellow-500', text: 'text-gray-900', icon: '🟡' },
    GREEN: { bg: 'bg-green-500', text: 'text-white', icon: '🟢' },
  }
  const statusConfigs: Record<string, { bg: string; text: string }> = {
    VETO: { bg: 'bg-red-600', text: 'text-white' },
    LOCKED: { bg: 'bg-gray-500', text: 'text-white' },
    OBSERVATION: { bg: 'bg-gray-400', text: 'text-white' },
    WARNING: { bg: 'bg-yellow-500', text: 'text-gray-900' },
    CLEAR: { bg: 'bg-green-500', text: 'text-white' },
  }
  const riskConfig = configs[level] || configs.RED
  const statusConfig = statusConfigs[status] || statusConfigs.OBSERVATION
  return (
    <div className="flex gap-1">
      <span className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-xs font-bold ${riskConfig.bg} ${riskConfig.text}`}>
        {riskConfig.icon} {level}
      </span>
      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${statusConfig.bg} ${statusConfig.text}`}>
        {status}
      </span>
    </div>
  )
}

const StationCard = ({
  title,
  cityNameEn,
  data,
  loading,
  onRefresh,
}: {
  title: string
  cityNameEn: string
  data: WeatherData | null
  loading: boolean
  onRefresh: () => void
}) => {
  const [todayUrlDate] = useState(getFormattedDateForUrl())
  const polymarketUrl = `https://polymarket.com/event/highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${todayUrlDate}`

  if (loading) {
    return (
      <div className="bg-white rounded-xl shadow p-4">
        <div className="animate-pulse space-y-3">
          <div className="h-6 bg-gray-200 rounded w-1/3"></div>
          <div className="h-4 bg-gray-200 rounded w-2/3"></div>
          <div className="h-4 bg-gray-200 rounded w-1/2"></div>
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="bg-white rounded-xl shadow p-4">
        <div className="flex items-center justify-between mb-3">
          <span className="text-base font-bold text-gray-800">{title}</span>
          <button onClick={onRefresh} className="px-3 py-1.5 bg-teal-500 text-white text-sm rounded-lg">
            获取数据
          </button>
        </div>
        <p className="text-gray-500 text-sm">点击按钮获取气象数据</p>
      </div>
    )
  }

  return (
    <div className="bg-white rounded-xl shadow p-3 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <a href={polymarketUrl} target="_blank" rel="noopener noreferrer" className="text-base font-bold text-gray-800">
            {title}
          </a>
          <p className="text-xs text-gray-500">{data.stationId}</p>
        </div>
        <div className="flex items-center gap-1">
          <RiskBadge level={data.riskLevel} status={data.tradingStatus} />
          <button onClick={onRefresh} className="p-1.5 bg-gray-100 rounded text-gray-600 text-sm">↻</button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="bg-blue-50 rounded-lg p-2 text-center">
          <p className="text-xs text-blue-600">最新</p>
          <p className="text-lg font-bold text-blue-700">{data.latestTemp}°</p>
        </div>
        <div className="bg-purple-50 rounded-lg p-2 text-center">
          <p className="text-xs text-purple-600">最高</p>
          <p className="text-lg font-bold text-purple-700">{data.actualMax}°</p>
        </div>
        <div className="bg-orange-50 rounded-lg p-2 text-center">
          <p className="text-xs text-orange-600">WU</p>
          <p className="text-lg font-bold text-orange-700">{data.wuMax}°</p>
        </div>
      </div>

      <div className="bg-gray-50 rounded-lg p-2">
        <div className="flex justify-between text-xs text-gray-500 mb-1">
          <span>铁底 {data.ironBottom.toFixed(1)}°</span>
          <span>预测 {data.predictedMax.toFixed(1)}°</span>
          <span>铁顶 {data.ironTop.toFixed(1)}°</span>
        </div>
        <div className="relative h-4 bg-gray-200 rounded-full overflow-hidden">
          <div className="absolute h-full bg-gradient-to-r from-green-400 via-yellow-400 to-red-400"
            style={{ left: `${Math.max(0, ((data.ironBottom - 15) / 20) * 100)}%`, right: `${Math.max(0, ((35 - data.ironTop) / 20) * 100)}%` }} />
        </div>
      </div>

      <div className="bg-teal-50 rounded-lg p-2">
        <p className="text-xs text-teal-600 mb-1">目标盘口: [{data.bracketLow} - {data.bracketHigh}°C]</p>
        <p className={`text-xs ${data.safetyMargin < 0.35 ? 'text-red-500' : 'text-teal-600'}`}>
          安全边际: {data.safetyMargin.toFixed(2)}°C
        </p>
      </div>

      <div className={`rounded-lg p-2 ${data.riskLevel === 'RED' ? 'bg-red-50' : data.riskLevel === 'YELLOW' ? 'bg-yellow-50' : 'bg-green-50'}`}>
        <p className={`text-xs ${data.riskLevel === 'RED' ? 'text-red-600' : data.riskLevel === 'YELLOW' ? 'text-yellow-700' : 'text-green-700'}`}>
          {data.riskMessage}
        </p>
        <p className="text-xs text-gray-600 mt-1">指令: {data.tradingInstruction}</p>
      </div>

      <div className="flex justify-between text-xs text-gray-400">
        <span>更新: {data.dataAgeMinutes.toFixed(0)}分钟前</span>
        {data.fallbackUsed && <span className="text-orange-500">备用: {data.fallbackSource}</span>}
      </div>
    </div>
  )
}

const STATIONS = [
  { key: 'chengdu', title: '成都双流', cityNameEn: 'Chengdu' },
  { key: 'beijing', title: '北京首都', cityNameEn: 'Beijing' },
  { key: 'madrid', title: '马德里', cityNameEn: 'Madrid' },
]

export default function MobileWeatherAnalysisPage() {
  const [activeTab, setActiveTab] = useState('chengdu')
  const [dataMap, setDataMap] = useState<Record<string, WeatherData | null>>({
    chengdu: null,
    beijing: null,
    madrid: null,
  })
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({
    chengdu: false,
    beijing: false,
    madrid: false,
  })

  const fetchData = async (station: string) => {
    setLoadingMap(prev => ({ ...prev, [station]: true }))
    try {
      const res = await fetch(`/api/weather/analysis?station=${station}`)
      const json: ApiResponse = await res.json()
      if (json.success) {
        setDataMap(prev => ({ ...prev, [station]: json.data }))
      }
    } catch (err) {
      console.error(`获取${station}数据失败:`, err)
    } finally {
      setLoadingMap(prev => ({ ...prev, [station]: false }))
    }
  }

  const fetchAll = async () => {
    STATIONS.forEach(s => fetchData(s.key))
  }

  const currentStation = STATIONS.find(s => s.key === activeTab)!

  return (
    <div className="flex flex-col h-full">
      <div className="bg-white border-b border-gray-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-bold text-gray-800">气象分析</h1>
          <button onClick={fetchAll} className="px-3 py-1 bg-teal-500 text-white text-sm rounded-lg">
            刷新全部
          </button>
        </div>
      </div>

      <div className="bg-white border-b border-gray-200">
        <div className="flex">
          {STATIONS.map(station => (
            <button
              key={station.key}
              onClick={() => setActiveTab(station.key)}
              className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
                activeTab === station.key
                  ? 'text-teal-600 border-b-2 border-teal-600'
                  : 'text-gray-500'
              }`}
            >
              {station.title}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-3">
        <StationCard
          title={currentStation.title}
          cityNameEn={currentStation.cityNameEn}
          data={dataMap[activeTab]}
          loading={loadingMap[activeTab]}
          onRefresh={() => fetchData(activeTab)}
        />

        <div className="mt-4 bg-gray-50 rounded-xl p-3">
          <h2 className="text-sm font-bold text-gray-700 mb-2">风控等级说明</h2>
          <div className="space-y-2 text-xs">
            <div className="bg-red-50 rounded-lg p-2">
              <p className="font-bold text-red-700">🔴 RED (熔断)</p>
              <p className="text-red-600">立即平仓 / 禁止开仓</p>
            </div>
            <div className="bg-yellow-50 rounded-lg p-2">
              <p className="font-bold text-yellow-700">🟡 YELLOW (预警)</p>
              <p className="text-yellow-600">停止开仓 / 持仓防守</p>
            </div>
            <div className="bg-green-50 rounded-lg p-2">
              <p className="font-bold text-green-700">🟢 GREEN (安全)</p>
              <p className="text-green-600">允许重仓狙击</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
