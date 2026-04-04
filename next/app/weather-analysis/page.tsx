'use client'

import { useState, useEffect } from 'react'
import { PCLayout } from '@/components/layout/PCLayout'

function getFormattedDateForUrl(): string {
  const now = new Date()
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
  stationReadings: Array<{ icao: string; temp: number; wx?: string; wind?: number; gust?: number; source: string }>
  madridSpecific?: {
    model: string
    modelMaxTime: string | null
    bias: number
    cappedBias: number
    dynamicDamping: number
    penalty: number
    adjustment: number
    triggerLock: boolean
    isGoldenHour: boolean
    timeWindow: string
    diagnostics: string[]
    modelRadiation: number
    modelCloudCover: number
  }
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
    <div className="flex gap-2">
      <span
        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-sm font-bold ${riskConfig.bg} ${riskConfig.text}`}
      >
        {riskConfig.icon} {level}
      </span>
      <span
        className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-bold ${statusConfig.bg} ${statusConfig.text}`}
      >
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
  const [todayUrlDate, setTodayUrlDate] = useState('')

  useEffect(() => {
    setTodayUrlDate(getFormattedDateForUrl())
  }, [])

  const polymarketUrl = `https://polymarket.com/event/highest-temperature-in-${cityNameEn
    .toLowerCase()
    .replace(/\s+/g, '-')}-on-${todayUrlDate}`

  if (loading) {
    return (
      <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-6">
        <div className="animate-pulse">
          <div className="h-8 bg-gray-200 rounded w-1/3 mb-4"></div>
          <div className="space-y-3">
            <div className="h-4 bg-gray-200 rounded w-3/4"></div>
            <div className="h-4 bg-gray-200 rounded w-1/2"></div>
          </div>
        </div>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-6">
        <div className="flex items-center justify-between mb-4">
          <a
            href={polymarketUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xl font-bold text-gray-800 hover:text-teal-600 transition-colors cursor-pointer"
          >
            {title}
          </a>
          <button
            onClick={onRefresh}
            className="px-3 py-1.5 bg-teal-500 text-white text-sm rounded-lg hover:bg-teal-600 transition-colors"
          >
            获取数据
          </button>
        </div>
        <p className="text-gray-500">点击按钮获取气象数据</p>
      </div>
    )
  }

  const isSafeYes = data.ironBottom > data.bracketHigh
  const isSafeNo = data.ironTop < data.bracketLow
  const isBattleZone = data.ironTop - data.ironBottom <= 1

  return (
    <div className="bg-white rounded-xl shadow-lg border border-gray-100 p-4 h-full flex flex-col">
      <div className="flex items-center justify-between mb-3">
        <div>
          <a
            href={polymarketUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-lg font-bold text-gray-800 hover:text-teal-600 transition-colors cursor-pointer"
          >
            {title}
          </a>
          <p className="text-xs text-gray-500">{data.stationId}</p>
        </div>
        <div className="flex items-center gap-2">
          <RiskBadge level={data.riskLevel} status={data.tradingStatus} />
          <button
            onClick={onRefresh}
            className="px-2 py-1 bg-gray-100 text-gray-600 text-xs rounded hover:bg-gray-200 transition-colors"
            title="刷新数据"
          >
            ↻
          </button>
        </div>
      </div>

      {/* 核心指标 */}
      <div className="grid grid-cols-3 gap-2 mb-3">
        <div className="bg-gradient-to-br from-blue-50 to-blue-100 rounded-lg p-2">
          <p className="text-xs text-blue-600 font-medium">最新温度</p>
          <p className="text-xl font-bold text-blue-700">{data.latestTemp}°C</p>
          <p className="text-xs text-blue-500">
            {new Date(data.latestTime).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
          </p>
        </div>
        <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-lg p-2">
          <p className="text-xs text-purple-600 font-medium">今日最高</p>
          <p className="text-xl font-bold text-purple-700">{data.actualMax}°C</p>
          <p className="text-xs text-purple-500">METAR级</p>
        </div>
        <div className="bg-gradient-to-br from-orange-50 to-orange-100 rounded-lg p-2">
          <p className="text-xs text-orange-600 font-medium">WU预言机</p>
          <p className="text-xl font-bold text-orange-700">{data.wuMax}°C</p>
          <p className="text-xs text-orange-500">结算级</p>
        </div>
      </div>

      {/* 铁底铁顶 */}
      <div className="bg-gray-50 rounded-lg p-3 mb-3">
        <h3 className="text-xs font-bold text-gray-700 mb-2">物理边界</h3>
        <div className="flex items-center gap-2">
          <div className="flex-1">
            <div className="flex justify-between text-xs text-gray-500 mb-1">
              <span>铁底</span>
              <span>铁顶</span>
            </div>
            <div className="relative h-6 bg-gray-200 rounded-full overflow-hidden">
              <div
                className="absolute h-full bg-gradient-to-r from-green-400 via-yellow-400 to-red-400"
                style={{
                  left: `${Math.max(0, ((data.ironBottom - 15) / 20) * 100)}%`,
                  right: `${Math.max(0, ((35 - data.ironTop) / 20) * 100)}%`,
                }}
              />
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-xs font-bold text-gray-700 bg-white/80 px-2 py-0.5 rounded">
                  {data.ironBottom.toFixed(1)}°C - {data.ironTop.toFixed(1)}°C
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="flex justify-between mt-1 text-xs text-gray-500">
          <span>
            预测: <strong className="text-gray-700">{data.predictedMax.toFixed(1)}°C</strong>
          </span>
          <span>
            太阳角: <strong className="text-gray-700">{data.solarAltitude.toFixed(1)}°</strong>
          </span>
        </div>
      </div>

      {/* Polymarket 合约市场 */}
      <div className="bg-gradient-to-r from-teal-50 to-cyan-50 rounded-xl p-4 mb-6">
        <h3 className="text-sm font-bold text-teal-700 mb-3">Polymarket 合约市场</h3>
        <div className="bg-white rounded-lg p-3 mb-3">
          <p className="text-xs text-gray-500 mb-2">合约规则: 最高温四舍五入后等于该整数</p>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div
              className={`p-2 rounded ${
                data.settlementCenter - 1 >= Math.round(data.ironBottom) ? 'bg-green-100' : 'bg-gray-100'
              }`}
            >
              <p className="text-xs text-gray-500">{data.settlementCenter - 1}°C</p>
              <p className="font-bold text-green-700">YES ✅</p>
              <p className="text-xs text-gray-400">铁底以上，确定达到</p>
            </div>
            <div className="bg-yellow-100 p-2 rounded border-2 border-yellow-300">
              <p className="text-xs text-gray-500">{data.settlementCenter}°C</p>
              <p className="font-bold text-yellow-700">?</p>
              <p className="text-xs text-yellow-600">预估结算</p>
            </div>
            <div
              className={`p-2 rounded ${
                data.settlementCenter + 1 <= Math.round(data.ironTop) ? 'bg-red-100' : 'bg-gray-100'
              }`}
            >
              <p className="text-xs text-gray-500">{data.settlementCenter + 1}°C</p>
              <p className="font-bold text-red-700">NO ✅</p>
              <p className="text-xs text-gray-400">铁顶以下，确定达不到</p>
            </div>
          </div>
        </div>
        <div className="flex justify-between text-xs">
          <span className="text-teal-600">预测值: {data.predictedMax.toFixed(1)}°C</span>
          <span className={data.safetyMargin < 0.35 ? 'text-red-500' : 'text-teal-600'}>
            安全边际: {data.safetyMargin.toFixed(2)}°C
          </span>
        </div>
      </div>

      {/* 交易建议 */}
      <div className="mb-6">
        <h3 className="text-sm font-bold text-gray-700 mb-3">交易决策</h3>
        <div className="space-y-2">
          {/* 低于铁底的档位 - 买 YES */}
          <div className="bg-green-50 p-2 rounded-lg">
            <p className="text-sm font-medium text-green-800 mb-1">🟢 安全区 - 买入 YES</p>
            <p className="text-xs text-green-600">
              {Math.round(data.ironBottom) - 1}°C 及以下档位：铁底({data.ironBottom.toFixed(1)}
              °C)已高于这些档位，确定会达到
            </p>
          </div>
          {/* 预估档位 */}
          <div className="bg-yellow-50 p-2 rounded-lg border border-yellow-200">
            <p className="text-sm font-medium text-yellow-800 mb-1">⚔️ 决战区 - {data.settlementCenter}°C</p>
            <p className="text-xs text-yellow-700">
              预估结算档位，预测值{data.predictedMax.toFixed(1)}°C四舍五入={Math.round(data.predictedMax)}°C
            </p>
          </div>
          {/* 高于铁顶的档位 - 买 NO */}
          <div className="bg-red-50 p-2 rounded-lg">
            <p className="text-sm font-medium text-red-800 mb-1">🔴 安全区 - 买入 NO</p>
            <p className="text-xs text-red-600">
              {Math.round(data.ironTop) + 1}°C 及以上档位：铁顶({data.ironTop.toFixed(1)}°C)已低于这些档位，确定达不到
            </p>
          </div>
        </div>
      </div>

      {/* ECMWF/AROME 数据 */}
      {data.ecmwfBaseline && (
        <div className="bg-indigo-50 rounded-xl p-4 mb-6">
          <h3 className="text-sm font-bold text-indigo-700 mb-2">
            {data.madridSpecific ? 'AROME 模型数据 (1.5km)' : 'ECMWF 模型数据'}
          </h3>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <span className="text-indigo-500">同期基准:</span>
              <span className="ml-2 font-medium text-indigo-700">{data.ecmwfBaseline}°C</span>
            </div>
            <div>
              <span className="text-indigo-500">预测峰值:</span>
              <span className="ml-2 font-medium text-indigo-700">
                {data.ecmwfMax}°C
                {data.madridSpecific?.modelMaxTime ? (
                  <span className="text-xs text-indigo-400 ml-1">@{data.madridSpecific.modelMaxTime}</span>
                ) : (
                  data.ecmwfMaxTime && (
                    <span className="text-xs text-indigo-400 ml-1">
                      @{new Date(data.ecmwfMaxTime).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )
                )}
              </span>
            </div>
            <div className="col-span-2">
              <span className="text-indigo-500">实时残差:</span>
              <span className={`ml-2 font-bold ${Math.abs(data.ecmwfBias) > 1.5 ? 'text-red-500' : 'text-indigo-700'}`}>
                {data.ecmwfBias >= 0 ? '+' : ''}
                {data.ecmwfBias.toFixed(2)}°C
              </span>
            </div>
            {/* 马德里专用残差分析 */}
            {data.madridSpecific && (
              <>
                <div className="col-span-1">
                  <span className="text-indigo-500">限制残差:</span>
                  <span className="ml-2 font-medium text-indigo-700">
                    {data.madridSpecific.cappedBias >= 0 ? '+' : ''}
                    {data.madridSpecific.cappedBias}°C
                  </span>
                </div>
                <div className="col-span-1">
                  <span className="text-indigo-500">动态阻尼:</span>
                  <span className="ml-2 font-medium text-indigo-700">
                    {(data.madridSpecific.dynamicDamping * 100).toFixed(0)}%
                  </span>
                </div>
                {data.madridSpecific.penalty !== 0 && (
                  <div className="col-span-1">
                    <span className="text-indigo-500">地形惩罚:</span>
                    <span className="ml-2 font-medium text-orange-600">
                      {data.madridSpecific.penalty >= 0 ? '+' : ''}
                      {data.madridSpecific.penalty}°C
                    </span>
                  </div>
                )}
                <div className="col-span-1">
                  <span className="text-indigo-500">修正系数:</span>
                  <span className="ml-2 font-medium text-indigo-700">
                    {data.madridSpecific.adjustment >= 0 ? '+' : ''}
                    {data.madridSpecific.adjustment}°C
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-indigo-500">时间窗口:</span>
                  <span
                    className={`ml-2 font-medium ${
                      data.madridSpecific.isGoldenHour ? 'text-green-600' : 'text-gray-600'
                    }`}
                  >
                    {data.madridSpecific.timeWindow}
                  </span>
                  {data.madridSpecific.triggerLock && (
                    <span className="ml-2 text-orange-500 font-bold">[极值锁定]</span>
                  )}
                </div>
                {data.madridSpecific.modelRadiation > 0 && (
                  <div className="col-span-1">
                    <span className="text-indigo-500">模型辐射:</span>
                    <span className="ml-2 font-medium text-indigo-700">{data.madridSpecific.modelRadiation}W/m²</span>
                  </div>
                )}
                {data.madridSpecific.modelCloudCover > 0 && (
                  <div className="col-span-1">
                    <span className="text-indigo-500">模型云量:</span>
                    <span className="ml-2 font-medium text-indigo-700">{data.madridSpecific.modelCloudCover}%</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* 哨兵站状态 */}
      <div className="bg-gray-50 rounded-xl p-4 mb-6">
        <h3 className="text-sm font-bold text-gray-700 mb-2">哨兵站监测</h3>
        <p className="text-sm text-gray-600 mb-3">{data.sentinelMessage}</p>
        <div className="space-y-2">
          {data.stationReadings.map((reading) => (
            <div
              key={reading.icao}
              className={`flex items-center justify-between px-3 py-2 rounded text-xs ${
                reading.icao === data.stationId
                  ? 'bg-blue-50 border border-blue-200'
                  : 'bg-white border border-gray-200'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="font-bold text-gray-700">{reading.icao}</span>
                {reading.icao === data.stationId && <span className="text-blue-500">(主站)</span>}
              </div>
              <div className="flex items-center gap-3">
                <span className="text-gray-600">{reading.temp}°C</span>
                {reading.wx && <span className="text-orange-500">{reading.wx}</span>}
                {reading.wind && reading.wind > 0 && <span className="text-gray-400">{reading.wind}节</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 物理归因诊断 - 马德里 V6.5 */}
      {data.madridSpecific && data.madridSpecific.diagnostics && data.madridSpecific.diagnostics.length > 0 && (
        <div className="bg-gradient-to-r from-purple-50 to-indigo-50 rounded-xl p-4 mb-6">
          <h3 className="text-sm font-bold text-purple-700 mb-3">物理归因诊断 - 马德里地形引擎 V6.5</h3>
          <div className="space-y-2">
            {data.madridSpecific.diagnostics.map((diag, index) => (
              <div key={index} className="flex items-start gap-2 text-xs">
                <span className="text-purple-500 mt-0.5">├─</span>
                <span className="text-gray-700">{diag}</span>
              </div>
            ))}
            <div className="flex items-start gap-2 text-xs">
              <span className="text-purple-500 mt-0.5">└─</span>
              <span className="text-purple-600 font-medium">归因结论: 残差主因已识别，策略权重已动态调整</span>
            </div>
          </div>
        </div>
      )}

      {/* 风控信息 */}
      <div
        className={`rounded-xl p-4 ${
          data.riskLevel === 'RED' ? 'bg-red-50' : data.riskLevel === 'YELLOW' ? 'bg-yellow-50' : 'bg-green-50'
        }`}
      >
        <h3 className="text-sm font-bold text-gray-700 mb-2">风控状态</h3>
        <p
          className={`text-sm ${
            data.riskLevel === 'RED'
              ? 'text-red-600'
              : data.riskLevel === 'YELLOW'
              ? 'text-yellow-700'
              : 'text-green-700'
          }`}
        >
          {data.riskMessage}
        </p>
        <p className="text-sm font-medium text-gray-700 mt-2">指令: {data.tradingInstruction}</p>
      </div>

      {/* 数据时效 */}
      <div className="mt-4 flex items-center justify-between text-xs text-gray-400">
        <span>
          数据更新: {data.dataAgeMinutes.toFixed(0)} 分钟前
          {data.dataStale && <span className="text-red-500 ml-1">(已过期)</span>}
        </span>
        {data.fallbackUsed && <span className="text-orange-500">备用源: {data.fallbackSource}</span>}
      </div>

      {/* 原始 METAR */}
      {data.recentMetars.length > 0 && (
        <div className="mt-4 pt-4 border-t border-gray-100">
          <h3 className="text-xs font-bold text-gray-500 mb-2">最近 METAR 报文</h3>
          <div className="space-y-1">
            {data.recentMetars.slice(0, 3).map((metar, idx) => (
              <p key={idx} className="text-xs text-gray-400 font-mono truncate">
                [{new Date(metar.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} {metar.temp}
                °C] {metar.raw}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default function WeatherAnalysisPage() {
  const [chengduData, setChengduData] = useState<WeatherData | null>(null)
  const [beijingData, setBeijingData] = useState<WeatherData | null>(null)
  const [madridData, setMadridData] = useState<WeatherData | null>(null)
  const [chengduLoading, setChengduLoading] = useState(false)
  const [beijingLoading, setBeijingLoading] = useState(false)
  const [madridLoading, setMadridLoading] = useState(false)

  const fetchChengdu = async () => {
    setChengduLoading(true)
    try {
      const res = await fetch('/api/weather/analysis?station=chengdu')
      const json: ApiResponse = await res.json()
      if (json.success) {
        setChengduData(json.data)
      }
    } catch (err) {
      console.error('获取成都数据失败:', err)
    } finally {
      setChengduLoading(false)
    }
  }

  const fetchBeijing = async () => {
    setBeijingLoading(true)
    try {
      const res = await fetch('/api/weather/analysis?station=beijing')
      const json: ApiResponse = await res.json()
      if (json.success) {
        setBeijingData(json.data)
      }
    } catch (err) {
      console.error('获取北京数据失败:', err)
    } finally {
      setBeijingLoading(false)
    }
  }

  const fetchMadrid = async () => {
    setMadridLoading(true)
    try {
      const res = await fetch('/api/weather/analysis?station=madrid')
      const json: ApiResponse = await res.json()
      if (json.success) {
        setMadridData(json.data)
      }
    } catch (err) {
      console.error('获取马德里数据失败:', err)
    } finally {
      setMadridLoading(false)
    }
  }

  return (
    <PCLayout>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex flex-col lg:flex-row gap-6">
          <div className="flex-1 min-w-0">
            <StationCard
              title="成都双流"
              cityNameEn="Chengdu"
              data={chengduData}
              loading={chengduLoading}
              onRefresh={fetchChengdu}
            />
          </div>
          <div className="flex-1 min-w-0">
            <StationCard
              title="北京首都"
              cityNameEn="Beijing"
              data={beijingData}
              loading={beijingLoading}
              onRefresh={fetchBeijing}
            />
          </div>
          <div className="flex-1 min-w-0">
            <StationCard
              title="马德里巴拉哈斯"
              cityNameEn="Madrid"
              data={madridData}
              loading={madridLoading}
              onRefresh={fetchMadrid}
            />
          </div>
        </div>

        <div className="mt-8 bg-gray-50 rounded-xl p-6">
          <h2 className="text-lg font-bold text-gray-800 mb-4">风控等级说明</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <div className="bg-red-50 rounded-lg p-4">
              <p className="font-bold text-red-700 mb-2">🔴 RED (熔断)</p>
              <p className="text-red-600">雷暴、阴天、数据陈旧、模型残差过大、安全垫击穿</p>
              <p className="text-red-500 mt-2 font-medium">指令: 立即平仓 / 禁止开仓</p>
            </div>
            <div className="bg-yellow-50 rounded-lg p-4">
              <p className="font-bold text-yellow-700 mb-2">🟡 YELLOW (预警)</p>
              <p className="text-yellow-700">外围雷暴、云层遮挡、安全垫收窄、ECMWF偏差</p>
              <p className="text-yellow-600 mt-2 font-medium">指令: 停止开仓 / 持仓防守</p>
            </div>
            <div className="bg-green-50 rounded-lg p-4">
              <p className="font-bold text-green-700 mb-2">🟢 GREEN (安全)</p>
              <p className="text-green-600">物理环境干净，安全边际充足</p>
              <p className="text-green-500 mt-2 font-medium">指令: 允许重仓狙击</p>
            </div>
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
