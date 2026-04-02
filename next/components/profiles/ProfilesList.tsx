'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useRouter, useSearchParams } from 'next/navigation'
import { RefreshCw, UserPlus } from 'lucide-react'
import { ProfileCard } from './ProfileCard'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { SmartMoneyAddressManager } from './SmartMoneyAddressManager'
import { MARKETS } from '@/config/markets'

interface Profile {
  trader_id: string
  market: string
  trader_name?: string
  smart_score: number
  smart_level: string
  smart_label: string
  recent_pf: number
  market_win_rate: number
  market_invested: number
  market_gain: number
  market_positions_count: number
  heavy_trades_count: number
  arbitrage_level?: string
  arbitrage_score?: number
}

export function ProfilesList() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [minScore, setMinScore] = useState(Number(searchParams.get('minScore')) || 0)
  const [minPf, setMinPf] = useState(Number(searchParams.get('minPf')) || 0)
  const [minWinRate, setMinWinRate] = useState(Number(searchParams.get('minWinRate')) || 0)
  const [minGain, setMinGain] = useState(Number(searchParams.get('minGain')) || 0)
  const [level, setLevel] = useState(searchParams.get('level') || '')
  const [market, setMarket] = useState(searchParams.get('market') || '')
  const [orderBy, setOrderBy] = useState(searchParams.get('orderBy') || 'smart_score')
  const [traderId, setTraderId] = useState('')
  const [showRefreshConfirm, setShowRefreshConfirm] = useState(false)

  const updateURL = (params: {
    minScore?: number
    minPf?: number
    minWinRate?: number
    minGain?: number
    level?: string
    market?: string
    orderBy?: string
  }) => {
    const newParams = new URLSearchParams(searchParams.toString())
    if (params.minScore !== undefined) {
      newParams.set('minScore', params.minScore.toString())
    }
    if (params.minPf !== undefined) {
      newParams.set('minPf', params.minPf.toString())
    }
    if (params.minWinRate !== undefined) {
      newParams.set('minWinRate', params.minWinRate.toString())
    }
    if (params.minGain !== undefined) {
      newParams.set('minGain', params.minGain.toString())
    }
    if (params.level !== undefined) {
      if (params.level) {
        newParams.set('level', params.level)
      } else {
        newParams.delete('level')
      }
    }
    if (params.market !== undefined) {
      if (params.market) {
        newParams.set('market', params.market)
      } else {
        newParams.delete('market')
      }
    }
    if (params.orderBy !== undefined) {
      newParams.set('orderBy', params.orderBy)
    }
    router.push(`/profiles?${newParams.toString()}`, { scroll: false })
  }

  const handleMinScoreChange = (value: number) => {
    setMinScore(value)
    updateURL({ minScore: value })
  }

  const handleMinPfChange = (value: number) => {
    setMinPf(value)
    updateURL({ minPf: value })
  }

  const handleMinWinRateChange = (value: number) => {
    setMinWinRate(value)
    updateURL({ minWinRate: value })
  }

  const handleMinGainChange = (value: number) => {
    setMinGain(value)
    updateURL({ minGain: value })
  }

  const handleLevelChange = (value: string) => {
    setLevel(value)
    updateURL({ level: value })
  }

  const handleMarketChange = (value: string) => {
    setMarket(value)
    updateURL({ market: value })
  }

  const handleOrderByChange = (value: string) => {
    setOrderBy(value)
    updateURL({ orderBy: value })
  }

  // 获取用户画像列表
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['profiles', minScore, minPf, minWinRate, minGain, level, market, orderBy],
    queryFn: async () => {
      const params = new URLSearchParams({
        minScore: minScore.toString(),
        minPf: minPf.toString(),
        minWinRate: minWinRate.toString(),
        minGain: minGain.toString(),
        orderBy,
        limit: '500',
      })
      if (level) params.append('level', level)
      if (market) params.append('market', market)

      const response = await fetch(`/api/profiles?${params}`)
      if (!response.ok) throw new Error('获取失败')
      return response.json()
    },
  })

  const profiles: Profile[] = data?.profiles || []

  // 采集单个用户
  const collectMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/profiles/collect?traderId=${id}`, { method: 'POST' })
      if (!response.ok) {
        const err = await response.json()
        throw new Error(err.error || '采集失败')
      }
      return response.json()
    },
    onSuccess: () => {
      setTraderId('')
      refetch()
    },
  })

  // 批量刷新有效用户
  const refreshMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/profiles/refresh', { method: 'POST' })
      if (!response.ok) {
        const err = await response.json()
        throw new Error(err.error || '刷新失败')
      }
      return response.json()
    },
    onSuccess: (data) => {
      console.log('刷新结果:', data)
      refetch()
    },
  })

  const handleCollect = () => {
    const id = traderId.trim()
    if (!id) return
    collectMutation.mutate(id)
  }

  const handleRefresh = () => {
    setShowRefreshConfirm(true)
  }

  const handleConfirmRefresh = () => {
    setShowRefreshConfirm(false)
    refreshMutation.mutate()
  }

  // 按用户分组（一个用户可能有多个市场的记录）
  const uniqueTraders = new Set(profiles.map((p) => p.trader_id)).size

  const levelStats = profiles.reduce<Record<string, number>>((acc, profile) => {
    const key = profile.smart_level || 'UNKNOWN'
    acc[key] = (acc[key] || 0) + 1
    return acc
  }, {})

  // 统计数据 (V14 6档)
  const stats = {
    total: profiles.length,
    traders: uniqueTraders,
    elite: levelStats['ELITE'] || 0,
    sharp: levelStats['SHARP'] || 0,
    skilled: levelStats['SKILLED'] || 0,
    average: levelStats['AVERAGE'] || 0,
    weak: levelStats['WEAK'] || 0,
    invalid: levelStats['INVALID'] || 0,
    avgScore:
      profiles.length > 0 ? (profiles.reduce((sum, p) => sum + p.smart_score, 0) / profiles.length).toFixed(1) : '0',
  }

  return (
    <div className="space-y-4">
      {/* 聪明钱地址管理 */}
      <SmartMoneyAddressManager />

      {/* 头部 */}
      <div className="bg-white rounded-lg shadow-sm p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Smart Money 用户画像</h1>
            <p className="text-xs text-gray-500 mt-0.5">基于 V14 Sports Edition 算法分析</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => refetch()}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-gray-500 text-white rounded-md hover:bg-gray-600 disabled:bg-gray-300 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              重载
            </button>
            <button
              onClick={handleRefresh}
              disabled={refreshMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-md hover:bg-primary-700 disabled:bg-primary-300 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshMutation.isPending ? 'animate-spin' : ''}`} />
              {refreshMutation.isPending ? '刷新中...' : '强制采集'}
            </button>
          </div>
        </div>
        {refreshMutation.isPending && (
          <div className="mb-3 p-2 bg-yellow-50 border border-yellow-200 rounded text-xs text-yellow-700">
            正在重新采集有效玩家持仓数据，请耐心等待...
          </div>
        )}
        {refreshMutation.isSuccess && (
          <div className="mb-3 p-2 bg-green-50 border border-green-200 rounded text-xs text-green-700">
            刷新完成！成功 {(refreshMutation.data as any)?.success || 0} 个，失败{' '}
            {(refreshMutation.data as any)?.failed || 0} 个
          </div>
        )}
        {refreshMutation.isError && (
          <div className="mb-3 p-2 bg-red-50 border border-red-200 rounded text-xs text-red-700">
            刷新失败: {(refreshMutation.error as Error).message}
          </div>
        )}

        {/* 采集用户 */}
        <div className="flex items-center gap-2 mb-3">
          <input
            type="text"
            value={traderId}
            onChange={(e) => setTraderId(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCollect()}
            placeholder="输入 Trader ID 采集用户"
            className="flex-1 px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-1 focus:ring-primary-500 focus:border-primary-500"
          />
          <button
            onClick={handleCollect}
            disabled={collectMutation.isPending || !traderId.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-green-600 text-white rounded-md hover:bg-green-700 disabled:bg-gray-400 transition-colors"
          >
            {collectMutation.isPending ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <UserPlus className="w-3.5 h-3.5" />
            )}
            采集
          </button>
        </div>
        {collectMutation.isError && (
          <p className="text-xs text-red-500 mb-2">{(collectMutation.error as Error).message}</p>
        )}
        {collectMutation.isSuccess && <p className="text-xs text-green-500 mb-2">采集成功！</p>}

        {/* 统计卡片 (V14 6档) */}
        <div className="flex flex-wrap gap-4 text-sm">
          <div>
            <span className="text-gray-500">记录:</span> <span className="font-medium">{stats.total}</span>{' '}
            <span className="text-gray-400">/ {stats.traders} 用户</span>
          </div>
          <div>
            <span className="text-red-600">ELITE:</span> <span className="font-medium">{stats.elite}</span>
          </div>
          <div>
            <span className="text-blue-600">SHARP:</span> <span className="font-medium">{stats.sharp}</span>
          </div>
          <div>
            <span className="text-green-600">SKILLED:</span> <span className="font-medium">{stats.skilled}</span>
          </div>
          <div>
            <span className="text-yellow-600">AVERAGE:</span> <span className="font-medium">{stats.average}</span>
          </div>
          <div>
            <span className="text-orange-500">WEAK:</span> <span className="font-medium">{stats.weak}</span>
          </div>
          <div>
            <span className="text-gray-400">INVALID:</span> <span className="font-medium">{stats.invalid}</span>
          </div>
          <div>
            <span className="text-gray-500">平均分:</span> <span className="font-medium">{stats.avgScore}</span>
          </div>
        </div>
      </div>

      {/* 筛选器 */}
      <div className="bg-white rounded-lg shadow-sm p-3">
        {/* 市场快捷选择 */}
        <div className="flex flex-wrap gap-1.5 mb-3">
          <button
            onClick={() => handleMarketChange('')}
            className={`px-2 py-1 text-xs rounded transition-colors ${
              market === '' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            全部
          </button>
          {MARKETS.map((m) => (
            <button
              key={m.id}
              onClick={() => handleMarketChange(m.id)}
              className={`px-2 py-1 text-xs rounded transition-colors ${
                market === m.id ? 'bg-primary-600 text-white' : `${m.color} hover:opacity-80`
              }`}
            >
              {m.emoji} {m.name}
            </button>
          ))}
          <button
            onClick={() => handleMarketChange('Other')}
            className={`px-2 py-1 text-xs rounded transition-colors ${
              market === 'Other' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Other
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <select
            value={market}
            onChange={(e) => handleMarketChange(e.target.value)}
            className="px-2 py-1 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-primary-500"
          >
            <option value="">全部市场</option>
            {MARKETS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            <option value="Other">Other</option>
          </select>
          <input
            type="number"
            value={minScore || ''}
            onChange={(e) => handleMinScoreChange(Number(e.target.value) || 0)}
            className="px-2 py-1 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-primary-500"
            placeholder="最低Score"
            min="0"
            max="100"
          />
          <input
            type="number"
            value={minPf || ''}
            onChange={(e) => handleMinPfChange(Number(e.target.value) || 0)}
            className="px-2 py-1 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-primary-500"
            placeholder="最低PF"
            min="0"
            step="0.1"
          />
          <input
            type="number"
            value={minWinRate || ''}
            onChange={(e) => handleMinWinRateChange(Number(e.target.value) || 0)}
            className="px-2 py-1 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-primary-500"
            placeholder="最低胜率%"
            min="0"
            max="100"
          />
          <input
            type="number"
            value={minGain || ''}
            onChange={(e) => handleMinGainChange(Number(e.target.value) || 0)}
            className="px-2 py-1 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-primary-500"
            placeholder="最低盈亏$"
          />
          <select
            value={level}
            onChange={(e) => handleLevelChange(e.target.value)}
            className="px-2 py-1 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-primary-500"
          >
            <option value="">全部等级</option>
            <option value="ELITE">ELITE 顶级玩家</option>
            <option value="SHARP">SHARP 聪明钱</option>
            <option value="SKILLED">SKILLED 有效玩家</option>
            <option value="AVERAGE">AVERAGE 普通玩家</option>
            <option value="WEAK">WEAK 弱势玩家</option>
            <option value="INVALID">INVALID 无效数据</option>
          </select>
          <select
            value={orderBy}
            onChange={(e) => handleOrderByChange(e.target.value)}
            className="px-2 py-1 text-sm border border-gray-300 rounded focus:ring-1 focus:ring-primary-500"
          >
            <option value="smart_score">Score排序</option>
            <option value="recent_pf">PF排序</option>
            <option value="market_gain">盈亏排序</option>
            <option value="market_win_rate">胜率排序</option>
            <option value="market_invested">投入排序</option>
          </select>
        </div>
      </div>

      {/* 用户列表 */}
      <div className="bg-white rounded-lg shadow-sm p-3">
        {isLoading ? (
          <div className="text-center py-8">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-600" />
          </div>
        ) : profiles.length === 0 ? (
          <div className="text-center py-8 text-gray-500">暂无数据</div>
        ) : (
          <div className="space-y-2">
            {profiles.map((profile, index) => (
              <ProfileCard key={`${profile.trader_id}-${profile.market}`} profile={profile} index={index + 1} />
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={showRefreshConfirm}
        title="强制采集确认"
        message="将重新采集所有「有效玩家」及以上用户的持仓数据，耗时较长，是否继续？"
        confirmText="开始采集"
        cancelText="取消"
        onConfirm={handleConfirmRefresh}
        onCancel={() => setShowRefreshConfirm(false)}
      />
    </div>
  )
}
