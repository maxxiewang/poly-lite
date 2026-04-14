'use client'

import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter, useSearchParams } from 'next/navigation'
import { RefreshCw, Cloud, TrendingUp, Percent, DollarSign } from 'lucide-react'

interface WeatherProfile {
  trader_id: string
  trader_name?: string
  smart_score: number
  smart_level: string
  smart_label: string
  total_roi: number
  total_win_rate: number
  profit_factor: number
  avg_win: number
  avg_loss: number
  weather_concentration: number
  total_trades: number
  total_invested: number
  total_realized_gain: number
  remark?: string
  last_updated_at?: string
}

const LEVEL_COLORS: Record<string, string> = {
  ELITE: 'bg-purple-100 text-purple-800 border-purple-200',
  SHARP: 'bg-green-100 text-green-800 border-green-200',
  SKILLED: 'bg-blue-100 text-blue-800 border-blue-200',
  NOISE: 'bg-gray-100 text-gray-600 border-gray-200',
}

const LEVEL_BADGES: Record<string, string> = {
  ELITE: '🔥 顶级',
  SHARP: '✅ 聪明钱',
  SKILLED: '⚠️ 有效',
  NOISE: '❌ 噪音',
}

export function WeatherProfilesList() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [minScore, setMinScore] = useState(Number(searchParams.get('minScore')) || 60)
  const [minWinRate, setMinWinRate] = useState(Number(searchParams.get('minWinRate')) || 0)
  const [minProfitFactor, setMinProfitFactor] = useState(Number(searchParams.get('minProfitFactor')) || 0)
  const [minConcentration, setMinConcentration] = useState(Number(searchParams.get('minConcentration')) || 0)
  const [level, setLevel] = useState(searchParams.get('level') || '')
  const [orderBy, setOrderBy] = useState(searchParams.get('orderBy') || 'smart_score')

  const updateURL = (params: {
    minScore?: number
    minWinRate?: number
    minProfitFactor?: number
    minConcentration?: number
    level?: string
    orderBy?: string
  }) => {
    const newParams = new URLSearchParams(searchParams.toString())
    if (params.minScore !== undefined) {
      newParams.set('minScore', params.minScore.toString())
    }
    if (params.minWinRate !== undefined) {
      newParams.set('minWinRate', params.minWinRate.toString())
    }
    if (params.minProfitFactor !== undefined) {
      newParams.set('minProfitFactor', params.minProfitFactor.toString())
    }
    if (params.minConcentration !== undefined) {
      newParams.set('minConcentration', params.minConcentration.toString())
    }
    if (params.level !== undefined) {
      if (params.level) {
        newParams.set('level', params.level)
      } else {
        newParams.delete('level')
      }
    }
    if (params.orderBy !== undefined) {
      newParams.set('orderBy', params.orderBy)
    }
    router.push(`/weather-profiles?${newParams.toString()}`, { scroll: false })
  }

  // 获取天气聪明钱列表（一次性拉取，前端筛选）
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['weather-profiles'],
    queryFn: async () => {
      const response = await fetch('/api/weather-profiles?limit=200')
      if (!response.ok) throw new Error('获取失败')
      return response.json()
    },
  })

  const rawProfiles = useMemo<WeatherProfile[]>(() => data?.profiles || [], [data?.profiles])

  // 前端筛选与排序
  const profiles = useMemo(() => {
    let result = rawProfiles
      .filter((p) => p.smart_score >= minScore)
      .filter((p) => p.total_win_rate * 100 >= minWinRate)
      .filter((p) => p.profit_factor >= minProfitFactor)
      .filter((p) => p.weather_concentration >= minConcentration)

    if (level) {
      result = result.filter((p) => p.smart_level === level)
    }

    result = result.sort((a, b) => {
      const key = orderBy as keyof WeatherProfile
      const aVal = (a[key] as number) ?? 0
      const bVal = (b[key] as number) ?? 0
      return bVal - aVal
    })

    return result
  }, [rawProfiles, minScore, minWinRate, minProfitFactor, minConcentration, level, orderBy])

  // 统计数据
  const stats = {
    total: profiles.length,
    elite: profiles.filter((p) => p.smart_level === 'ELITE').length,
    sharp: profiles.filter((p) => p.smart_level === 'SHARP').length,
    avgScore: profiles.length > 0 
      ? (profiles.reduce((sum, p) => sum + p.smart_score, 0) / profiles.length).toFixed(1)
      : '0',
  }

  return (
    <div className="space-y-4">
      {/* 标题栏 */}
      <div className="bg-white rounded-lg shadow-sm p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Cloud className="w-8 h-8 text-cyan-600" />
            <div>
              <h1 className="text-xl font-bold text-gray-900">天气聪明钱</h1>
              <p className="text-sm text-gray-500">Weather Smart Money</p>
            </div>
          </div>
          <button
            onClick={() => refetch()}
            disabled={isLoading}
            className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-700 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {/* 统计卡片 */}
      <div className="grid grid-cols-4 gap-4">
        <div className="bg-white rounded-lg shadow-sm p-4">
          <div className="text-sm text-gray-500">总用户数</div>
          <div className="text-2xl font-bold text-gray-900">{stats.total}</div>
        </div>
        <div className="bg-white rounded-lg shadow-sm p-4">
          <div className="text-sm text-gray-500">顶级玩家</div>
          <div className="text-2xl font-bold text-purple-600">{stats.elite}</div>
        </div>
        <div className="bg-white rounded-lg shadow-sm p-4">
          <div className="text-sm text-gray-500">聪明钱</div>
          <div className="text-2xl font-bold text-green-600">{stats.sharp}</div>
        </div>
        <div className="bg-white rounded-lg shadow-sm p-4">
          <div className="text-sm text-gray-500">平均得分</div>
          <div className="text-2xl font-bold text-cyan-600">{stats.avgScore}</div>
        </div>
      </div>

      {/* 筛选栏 */}
      <div className="bg-white rounded-lg shadow-sm p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">最低分数:</span>
            <input
              type="number"
              value={minScore}
              onChange={(e) => {
                const val = parseInt(e.target.value) || 0
                setMinScore(val)
                updateURL({ minScore: val })
              }}
              className="w-20 px-2 py-1 border rounded text-sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">最低胜率:</span>
            <input
              type="number"
              step="0.1"
              value={minWinRate}
              onChange={(e) => {
                const val = parseFloat(e.target.value) || 0
                setMinWinRate(val)
                updateURL({ minWinRate: val })
              }}
              className="w-20 px-2 py-1 border rounded text-sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">最低盈亏比:</span>
            <input
              type="number"
              step="0.1"
              value={minProfitFactor}
              onChange={(e) => {
                const val = parseFloat(e.target.value) || 0
                setMinProfitFactor(val)
                updateURL({ minProfitFactor: val })
              }}
              className="w-20 px-2 py-1 border rounded text-sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">最低专精度:</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="1"
              value={minConcentration}
              onChange={(e) => {
                const val = parseFloat(e.target.value) || 0
                setMinConcentration(val)
                updateURL({ minConcentration: val })
              }}
              className="w-20 px-2 py-1 border rounded text-sm"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">等级:</span>
            <select
              value={level}
              onChange={(e) => {
                setLevel(e.target.value)
                updateURL({ level: e.target.value })
              }}
              className="px-2 py-1 border rounded text-sm"
            >
              <option value="">全部</option>
              <option value="ELITE">顶级</option>
              <option value="SHARP">聪明钱</option>
              <option value="SKILLED">有效</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">排序:</span>
            <select
              value={orderBy}
              onChange={(e) => {
                setOrderBy(e.target.value)
                updateURL({ orderBy: e.target.value })
              }}
              className="px-2 py-1 border rounded text-sm"
            >
              <option value="smart_score">综合得分</option>
              <option value="total_roi">整体ROI</option>
              <option value="total_win_rate">胜率</option>
              <option value="profit_factor">盈亏比</option>
              <option value="weather_concentration">专精度</option>
            </select>
          </div>
        </div>
      </div>

      {/* 用户列表 */}
      <div className="bg-white rounded-lg shadow-sm">
        {isLoading ? (
          <div className="text-center py-12">
            <RefreshCw className="w-8 h-8 animate-spin mx-auto text-cyan-600" />
            <p className="mt-2 text-gray-500">加载中...</p>
          </div>
        ) : profiles.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            <Cloud className="w-12 h-12 mx-auto mb-2 text-gray-300" />
            <p>暂无数据</p>
          </div>
        ) : (
          <div className="divide-y">
            {profiles.map((profile) => (
              <div
                key={profile.trader_id}
                className="p-4 hover:bg-gray-50 transition-colors cursor-pointer"
                onClick={() => window.open(`https://polymarketanalytics.com/traders/${profile.trader_id}`, '_blank')}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    {/* 排名/分数 */}
                    <div className="w-16 text-center">
                      <div className="text-2xl font-bold text-cyan-600">
                        {profile.smart_score.toFixed(0)}
                      </div>
                      <div className="text-xs text-gray-400">得分</div>
                    </div>

                    {/* 用户信息 */}
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-gray-900">
                          {profile.trader_name || profile.trader_id.slice(0, 8)}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-xs rounded border ${
                            LEVEL_COLORS[profile.smart_level] || LEVEL_COLORS.NOISE
                          }`}
                        >
                          {LEVEL_BADGES[profile.smart_level] || profile.smart_level}
                        </span>
                      </div>
                      <div className="text-sm text-gray-500 mt-1">
                        {profile.trader_id.slice(0, 12)}... | {profile.total_trades} 笔交易
                      </div>
                    </div>
                  </div>

                  {/* 指标 */}
                  <div className="flex items-center gap-6">
                    <div className="text-center">
                      <div className="flex items-center gap-1 text-sm text-gray-500">
                        <TrendingUp className="w-3 h-3" />
                        整体ROI
                      </div>
                      <div className={`font-medium ${profile.total_roi >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        {(profile.total_roi * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div className="text-center">
                      <div className="flex items-center gap-1 text-sm text-gray-500">
                        <Percent className="w-3 h-3" />
                        胜率
                      </div>
                      <div className="font-medium text-gray-900">
                        {(profile.total_win_rate * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div className="text-center">
                      <div className="flex items-center gap-1 text-sm text-gray-500">
                        <DollarSign className="w-3 h-3" />
                        盈亏比
                      </div>
                      <div className={`font-medium ${profile.profit_factor >= 1.5 ? 'text-green-600' : 'text-yellow-600'}`}>
                        {profile.profit_factor.toFixed(2)}
                      </div>
                    </div>
                    <div className="text-center">
                      <div className="flex items-center gap-1 text-sm text-gray-500">
                        <Cloud className="w-3 h-3" />
                        专精度
                      </div>
                      <div className={`font-medium ${profile.weather_concentration >= 0.5 ? 'text-cyan-600' : 'text-gray-600'}`}>
                        {(profile.weather_concentration * 100).toFixed(0)}%
                      </div>
                    </div>
                    <div className="text-right w-24">
                      <div className="text-sm text-gray-500">总盈亏</div>
                      <div className={`font-medium ${profile.total_realized_gain >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        ${profile.total_realized_gain.toFixed(0)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
