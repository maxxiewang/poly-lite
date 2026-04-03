'use client'

import { useState, useEffect } from 'react'
import { PCLayout } from '@/components/layout/PCLayout'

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
  data,
  loading,
  onRefresh,
}: {
  title: string
  data: WeatherData | null
  loading: boolean
  onRefresh: () => void
}) => {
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
          <h2 className="text-xl font-bold text-gray-800">{title}</h2>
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
    <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-2xl font-bold text-gray-800">{title}</h2>
          <p className="text-sm text-gray-500 mt-1">{data.stationId}</p>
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
      <div className="grid grid-cols-3 gap-4 mb-6">
        <div className="bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl p-4">
          <p className="text-xs text-blue-600 font-medium mb-1">最新温度</p>
          <p className="text-2xl font-bold text-blue-700">{data.latestTemp}°C</p>
          <p className="text-xs text-blue-500 mt-1">
            {new Date(data.latestTime).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
          </p>
        </div>
        <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl p-4">
          <p className="text-xs text-purple-600 font-medium mb-1">今日最高</p>
          <p className="text-2xl font-bold text-purple-700">{data.actualMax}°C</p>
          <p className="text-xs text-purple-500 mt-1">METAR级</p>
        </div>
        <div className="bg-gradient-to-br from-orange-50 to-orange-100 rounded-xl p-4">
          <p className="text-xs text-orange-600 font-medium mb-1">WU预言机</p>
          <p className="text-2xl font-bold text-orange-700">{data.wuMax}°C</p>
          <p className="text-xs text-orange-500 mt-1">结算级</p>
        </div>
      </div>

      {/* 铁底铁顶 */}
      <div className="bg-gray-50 rounded-xl p-4 mb-6">
        <h3 className="text-sm font-bold text-gray-700 mb-3">物理边界</h3>
        <div className="flex items-center gap-4">
          <div className="flex-1">
            <div className="flex justify-between text-xs text-gray-500 mb-1">
              <span>铁底 (已成事实)</span>
              <span>铁顶 (物理极限)</span>
            </div>
            <div className="relative h-8 bg-gray-200 rounded-full overflow-hidden">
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
        <div className="flex justify-between mt-2 text-xs text-gray-500">
          <span>
            预测最高: <strong className="text-gray-700">{data.predictedMax.toFixed(1)}°C</strong>
          </span>
          <span>
            太阳高度角: <strong className="text-gray-700">{data.solarAltitude.toFixed(1)}°</strong>
          </span>
        </div>
      </div>

      {/* Polymarket 合约市场 */}
      <div className="bg-gradient-to-r from-teal-50 to-cyan-50 rounded-xl p-4 mb-6">
        <h3 className="text-sm font-bold text-teal-700 mb-3">Polymarket 合约市场</h3>
        <div className="grid grid-cols-2 gap-3 mb-3">
          {/* 预估结算温度对应的合约 */}
          <div className="bg-white rounded-lg p-3 text-center border-2 border-teal-200">
            <p className="text-xs text-gray-500 mb-1">{data.settlementCenter}°C 合约</p>
            <p className="text-lg font-bold text-teal-700">YES / NO</p>
            <p className="text-xs text-teal-600 mt-1">预估结算值</p>
          </div>
          {/* 安全边际 */}
          <div className="bg-white rounded-lg p-3 text-center">
            <p className="text-xs text-gray-500 mb-1">安全边际</p>
            <p className={`text-lg font-bold ${data.safetyMargin < 0.35 ? 'text-red-500' : 'text-teal-700'}`}>
              {data.safetyMargin.toFixed(2)}°C
            </p>
            <p className="text-xs text-gray-400 mt-1">{data.safetyMargin < 0.35 ? '危险' : '安全'}</p>
          </div>
        </div>
        <p className="text-xs text-teal-600">
          每个整数温度都有独立的 YES/NO 市场 (如: 21°C YES, 21°C NO, 22°C YES, 22°C NO)
        </p>
      </div>

      {/* 交易建议 */}
      <div className="mb-6">
        <h3 className="text-sm font-bold text-gray-700 mb-3">交易决策</h3>
        <div className="space-y-2">
          {/* 买入低于铁底的合约 YES */}
          <div
            className={`flex items-center gap-2 p-2 rounded-lg ${
              data.ironBottom > data.settlementCenter - 1 ? 'bg-green-100' : 'bg-gray-100'
            }`}
          >
            <span className="text-lg">{data.ironBottom > data.settlementCenter - 1 ? '✅' : '⛔'}</span>
            <span className="text-sm">
              <strong>买入 &lt;{Math.floor(data.ironBottom)}°C YES:</strong> 铁底已高于该档位，确定会达到
            </span>
          </div>
          {/* 买入高于铁顶的合约 NO */}
          <div
            className={`flex items-center gap-2 p-2 rounded-lg ${
              data.ironTop < data.settlementCenter + 1 ? 'bg-green-100' : 'bg-gray-100'
            }`}
          >
            <span className="text-lg">{data.ironTop < data.settlementCenter + 1 ? '✅' : '⛔'}</span>
            <span className="text-sm">
              <strong>买入 &gt;{Math.ceil(data.ironTop)}°C NO:</strong> 铁顶已低于该档位，确定达不到
            </span>
          </div>
          {/* 预估档位 */}
          <div className="bg-yellow-50 flex items-center gap-2 p-2 rounded-lg">
            <span className="text-lg">⚔️</span>
            <span className="text-sm">
              <strong>{data.settlementCenter}°C 合约:</strong> 预估结算档位，处于决战区间
            </span>
          </div>
        </div>
      </div>

      {/* ECMWF 数据 */}
      {data.ecmwfBaseline && (
        <div className="bg-indigo-50 rounded-xl p-4 mb-6">
          <h3 className="text-sm font-bold text-indigo-700 mb-2">ECMWF 模型数据</h3>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <span className="text-indigo-500">同期基准:</span>
              <span className="ml-2 font-medium text-indigo-700">{data.ecmwfBaseline}°C</span>
            </div>
            <div>
              <span className="text-indigo-500">预测峰值:</span>
              <span className="ml-2 font-medium text-indigo-700">
                {data.ecmwfMax}°C
                {data.ecmwfMaxTime && (
                  <span className="text-xs text-indigo-400 ml-1">
                    @{new Date(data.ecmwfMaxTime).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                  </span>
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
          </div>
        </div>
      )}

      {/* 哨兵站状态 */}
      <div className="bg-gray-50 rounded-xl p-4 mb-6">
        <h3 className="text-sm font-bold text-gray-700 mb-2">哨兵站监测</h3>
        <p className="text-sm text-gray-600">{data.sentinelMessage}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {data.stationReadings.map((reading) => (
            <span
              key={reading.icao}
              className="inline-flex items-center px-2 py-1 rounded bg-white text-xs text-gray-600 border border-gray-200"
            >
              {reading.icao}: {reading.temp}°C
            </span>
          ))}
        </div>
      </div>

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
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">气象套利分析</h1>
          <p className="text-gray-500 mt-1">基于 ECMWF 模型 + 铁底铁顶 + 三阶风控</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <StationCard title="成都双流" data={chengduData} loading={chengduLoading} onRefresh={fetchChengdu} />
          <StationCard title="北京首都" data={beijingData} loading={beijingLoading} onRefresh={fetchBeijing} />
          <StationCard title="马德里巴拉哈斯" data={madridData} loading={madridLoading} onRefresh={fetchMadrid} />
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
