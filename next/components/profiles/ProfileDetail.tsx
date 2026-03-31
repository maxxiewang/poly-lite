'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { useState, useMemo } from 'react'
import { RefreshCw, Edit2, Check, X, Download } from 'lucide-react'
import HistoricalPnLChart from '@/components/charts/HistoricalPnLChart'
import ROIDistributionChart from '@/components/charts/ROIDistributionChart'
import { MARKETS, getMarketEmoji, getMarketColor } from '@/config/markets'

interface ProfileDetailProps {
  traderId: string
}

// 检查 tags 是否匹配市场
const matchesMarket = (tags: string, market: string): boolean => {
  const marketConfig = MARKETS.find((m) => m.id === market)
  const tagList = marketConfig?.tags || [market]
  return tagList.some((tag) => tags.includes(tag))
}

export function ProfileDetail({ traderId }: ProfileDetailProps) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [selectedMarket, setSelectedMarket] = useState<string>('all')
  const [selectedProfileMarket, setSelectedProfileMarket] = useState<string>('') // 新增：选中的画像市场
  const [editingRemark, setEditingRemark] = useState<string | null>(null) // 正在编辑备注的市场
  const [remarkValue, setRemarkValue] = useState<string>('') // 备注输入值
  const [remarkLoading, setRemarkLoading] = useState(false)

  // 采集用户数据
  const collectMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/profiles/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ traderId }),
      })
      if (!response.ok) throw new Error('采集失败')
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['profile', traderId] })
      queryClient.invalidateQueries({ queryKey: ['pnl-history', traderId] })
    },
  })

  // 获取用户画像详情
  const { data, isLoading } = useQuery({
    queryKey: ['profile', traderId],
    queryFn: async () => {
      const response = await fetch(`/api/profiles/${traderId}`)
      if (!response.ok) throw new Error('获取失败')
      return response.json()
    },
  })

  const [localProfiles, setLocalProfiles] = useState<any[]>([])
  const [pnlMarket, setPnlMarket] = useState<string>('all')
  const [hasSetDefaultMarket, setHasSetDefaultMarket] = useState(false)

  const profiles = useMemo(() => {
    if (localProfiles.length > 0) return localProfiles
    return data?.profiles || []
  }, [data?.profiles, localProfiles])
  // 同步远程数据到本地，并设置默认市场为最佳市场
  useMemo(() => {
    if (data?.profiles && localProfiles.length === 0) {
      setLocalProfiles(data.profiles)
    }
    if (data?.top_profile?.market && !hasSetDefaultMarket) {
      setSelectedMarket(data.top_profile.market)
      setPnlMarket(data.top_profile.market)
      setHasSetDefaultMarket(true)
    }
  }, [data?.profiles, data?.top_profile, localProfiles.length, hasSetDefaultMarket])
  const topProfile = data?.top_profile // 最高分市场的画像
  const allPositions = useMemo(() => data?.positions || [], [data?.positions])

  // 获取 PnL 历史数据
  const { data: pnlData, isLoading: pnlLoading } = useQuery({
    queryKey: ['pnl-history', traderId, pnlMarket],
    queryFn: async () => {
      const response = await fetch(`/api/profiles/${traderId}/pnl-history?market=${pnlMarket}`)
      if (!response.ok) throw new Error('获取失败')
      return response.json()
    },
    enabled: !!traderId,
  })

  // 直接从 profiles 提取市场列表（user_sports_profiles 表已经按市场统计好了）
  const markets = useMemo(() => {
    return profiles.map((p: any) => p.market).sort()
  }, [profiles])

  // 根据选择的市场过滤持仓，并按 event_time 由近到远排序
  const positions = useMemo(() => {
    let filtered =
      selectedMarket === 'all'
        ? allPositions
        : allPositions.filter((pos: any) => {
            const tags = pos.tags || ''
            return matchesMarket(tags, selectedMarket)
          })

    // 按 event_time 由近到远排序（最近的比赛在前）
    return filtered.sort((a: any, b: any) => {
      const timeA = a.event_time || ''
      const timeB = b.event_time || ''

      // 降序排序（最近的在前）
      if (timeB > timeA) return 1
      if (timeB < timeA) return -1
      return 0
    })
  }, [allPositions, selectedMarket])

  // 根据 pnlMarket 过滤已结算持仓（用于 ROI 分布图）
  const pnlPositions = useMemo(() => {
    return allPositions.filter((pos: any) => {
      // 只取已结算持仓
      if ((pos.current_value || 0) > 2) return false
      // 按市场过滤
      if (pnlMarket === 'all') return true
      const tags = pos.tags || ''
      return matchesMarket(tags, pnlMarket)
    })
  }, [allPositions, pnlMarket])

  // 保存备注
  const handleSaveRemark = async (market: string) => {
    setRemarkLoading(true)
    try {
      const res = await fetch(`/api/profiles/${traderId}/remark`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market, remark: remarkValue }),
      })
      if (res.ok) {
        setLocalProfiles((prev) => prev.map((p) => (p.market === market ? { ...p, remark: remarkValue } : p)))
        setEditingRemark(null)
      }
    } catch (error) {
      console.error('保存备注失败:', error)
    } finally {
      setRemarkLoading(false)
    }
  }

  if (isLoading) {
    return (
      <div className="text-center py-12">
        <RefreshCw className="w-8 h-8 animate-spin mx-auto text-primary-600" />
        <p className="mt-4 text-gray-600">加载中...</p>
      </div>
    )
  }

  if (!topProfile || profiles.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-600">用户画像不存在</p>
        <p className="text-sm text-gray-500 mt-2">请先在比赛详情页采集该用户的画像数据</p>
      </div>
    )
  }

  // 默认选中最高分市场
  const currentProfile = selectedProfileMarket
    ? profiles.find((p: any) => p.market === selectedProfileMarket) || topProfile
    : topProfile

  // 等级颜色（6档）
  const getLevelColor = (level: string) => {
    switch (level) {
      case 'ELITE':
        return 'bg-red-100 text-red-800 border-red-200'
      case 'SHARP':
        return 'bg-blue-100 text-blue-800 border-blue-200'
      case 'SKILLED':
        return 'bg-green-100 text-green-800 border-green-200'
      case 'AVERAGE':
        return 'bg-yellow-100 text-yellow-800 border-yellow-200'
      case 'WEAK':
        return 'bg-orange-100 text-orange-800 border-orange-200'
      case 'INVALID':
      default:
        return 'bg-gray-100 text-gray-800 border-gray-200'
    }
  }

  const getScoreColor = (score: number) => {
    if (score >= 70) return 'text-red-600' // ELITE
    if (score >= 55) return 'text-blue-600' // SHARP
    if (score >= 40) return 'text-green-600' // SKILLED
    if (score >= 25) return 'text-yellow-600' // AVERAGE
    if (score >= 10) return 'text-orange-500' // WEAK
    return 'text-gray-400' // INVALID
  }

  return (
    <div className="space-y-6">
      {/* 头部 */}
      <div className="bg-white rounded-lg shadow-sm p-6">
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-gray-900">{topProfile.trader_name || '匿名用户'}</h1>
              <div className="flex items-center gap-2">
                <a
                  href={`https://polymarket.com/profile/${topProfile.trader_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block w-5 h-5 rounded overflow-hidden hover:opacity-80 transition-opacity"
                  title="在 Polymarket 查看"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/icons/polymarket.jpeg" alt="Polymarket" className="w-full h-full object-cover" />
                </a>
                <a
                  href={`https://polymarketanalytics.com/traders/${topProfile.trader_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block w-5 h-5 rounded overflow-hidden hover:opacity-80 transition-opacity"
                  title="在 Polymarket Analytics 查看"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/icons/polymarket-anaytics.png" alt="Analytics" className="w-full h-full object-cover" />
                </a>
                <button
                  onClick={() => collectMutation.mutate()}
                  disabled={collectMutation.isPending}
                  className="p-1 rounded hover:bg-gray-100 transition-colors disabled:opacity-50"
                  title="重新采集数据"
                >
                  {collectMutation.isPending ? (
                    <RefreshCw className="w-4 h-4 text-gray-500 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4 text-gray-500" />
                  )}
                </button>
              </div>
            </div>
            <span className="text-sm font-mono text-gray-500">{topProfile.trader_id}</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">该用户在 {profiles.length} 个市场有数据，最佳市场：</span>
            <span className={`text-lg font-bold ${getScoreColor(topProfile.smart_score)}`}>{topProfile.market}</span>
            <span
              className={`px-3 py-1 text-xs font-semibold rounded-full border ${getLevelColor(topProfile.smart_level)}`}
            >
              {topProfile.smart_label}
            </span>
            <span className={`text-lg font-bold ${getScoreColor(topProfile.smart_score)}`}>
              {topProfile.smart_score.toFixed(1)}
            </span>
          </div>
        </div>
      </div>

      {/* 各市场 Smart Score 画像表格 */}
      <div className="bg-white rounded-lg shadow-sm p-6">
        <h3 className="font-semibold text-gray-900 mb-2">各市场 Smart Score 画像</h3>
        <p className="text-xs text-red-600 mb-4">
          ⚠️ 注意：此表格的&quot;盈亏&quot;仅反映 TOP80% 重仓单的表现，用于计算 Smart Score；与下方 Historical PnL
          的全部持仓累计盈亏不同，两者数据不一致是正常的设计行为。
        </p>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">市场</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">备注</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Smart Score</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">等级</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">盈亏比</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">原始胜率</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">投入</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">中位数</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">盈亏</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">持仓数</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">重仓</th>
                <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase">算法详情</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {profiles.map((p: any) => {
                return (
                  <tr key={p.market} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-sm">
                      <div className="flex items-center gap-2">
                        <span className="text-lg">{getMarketEmoji(p.market)}</span>
                        <span className="font-medium text-gray-900">{p.market}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {editingRemark === p.market ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={remarkValue}
                            onChange={(e) => setRemarkValue(e.target.value)}
                            className="w-32 px-2 py-1 text-xs border border-primary-400 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 bg-primary-50"
                            placeholder="输入备注"
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                handleSaveRemark(p.market)
                              } else if (e.key === 'Escape') {
                                setEditingRemark(null)
                              }
                            }}
                          />
                          <button
                            onClick={() => handleSaveRemark(p.market)}
                            disabled={remarkLoading}
                            className="p-1 text-green-600 hover:bg-green-50 rounded"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => setEditingRemark(null)}
                            className="p-1 text-gray-400 hover:bg-gray-100 rounded"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          {p.remark ? (
                            <span className="text-sm font-bold text-red-600" title={p.remark}>
                              {p.remark}
                            </span>
                          ) : null}
                          <button
                            onClick={() => {
                              setEditingRemark(p.market)
                              setRemarkValue(p.remark || '')
                            }}
                            className="p-1 text-gray-400 hover:text-primary-600 hover:bg-gray-100 rounded"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-right">
                      <span className={`text-lg font-bold ${getScoreColor(p.smart_score)}`}>
                        {p.smart_score.toFixed(1)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <span
                        className={`px-2 py-1 text-xs font-semibold rounded-full border ${getLevelColor(
                          p.smart_level
                        )}`}
                      >
                        {p.smart_label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-right font-medium text-gray-900">
                      {p.recent_pf?.toFixed(2) || 0}
                    </td>
                    <td className="px-4 py-3 text-sm text-right font-medium text-gray-900">
                      {p.market_win_rate?.toFixed(1) || 0}%
                    </td>
                    <td className="px-4 py-3 text-sm text-right font-medium text-gray-900">
                      ${Math.round(p.market_invested / 1000)}K
                    </td>
                    <td className="px-4 py-3 text-sm text-right font-medium text-gray-600">
                      {(() => {
                        const median = p.median_invested || 0
                        if (median >= 1000) {
                          return `$${(median / 1000).toFixed(1)}K`
                        }
                        return `$${Math.round(median)}`
                      })()}
                    </td>
                    <td className="px-4 py-3 text-sm text-right">
                      <span className={`font-medium ${p.market_gain >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        {p.market_gain >= 0 ? '+' : ''}${Math.round(p.market_gain / 1000)}K
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-right text-gray-900">{p.market_positions_count}</td>
                    <td className="px-4 py-3 text-sm text-right text-gray-900">{p.heavy_trades_count}</td>
                    <td className="px-4 py-3 text-sm text-center">
                      <button
                        onClick={() => setSelectedProfileMarket(p.market)}
                        className={`px-3 py-1 text-xs rounded-md transition-colors ${
                          p.market === currentProfile.market
                            ? 'bg-primary-600 text-white'
                            : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                        }`}
                      >
                        {p.market === currentProfile.market ? '已选中' : '查看'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* V15 算法详细指标 */}
      <div className="bg-white rounded-lg shadow-sm p-6">
        <h3 className="font-semibold text-gray-900 mb-4">{currentProfile.market} 市场 V15 算法详情</h3>
        {/* 公式说明 */}
        <div className="mb-4 p-3 bg-gray-50 rounded-lg text-sm text-gray-600">
          <span className="font-medium">公式：</span>
          Smart Score = 基础分 × 可信度 × Gini × 剥头皮 × 胜率
          <span className="ml-4 text-gray-400">
            = {currentProfile.base_score?.toFixed(1) || 0} × {currentProfile.credibility_factor?.toFixed(3) || 1} ×{' '}
            {currentProfile.gini_factor?.toFixed(3) || 1} × {(currentProfile as any).scalping_factor?.toFixed(3) || 1} ×{' '}
            {(currentProfile as any).win_rate_factor?.toFixed(3) || 1} ={' '}
            <span className="font-bold text-gray-900">{currentProfile.smart_score?.toFixed(1) || 0}</span>
          </span>
        </div>
        {/* 五大模块 */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          {/* 基础分 */}
          <div className="border rounded-lg p-4">
            <h4 className="font-medium text-gray-900 mb-3 flex items-center gap-2">
              <span className="w-3 h-3 bg-purple-500 rounded-full"></span>
              基础分 <span className="text-purple-600 font-bold">{currentProfile.base_score?.toFixed(1) || 0}</span>
              <span className="text-xs text-gray-400">/ 100</span>
            </h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">近期PF得分</span>
                <span className="font-medium">
                  {currentProfile.recent_pf_score?.toFixed(1) || 0} <span className="text-gray-400">/ 60</span>
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">历史PF得分</span>
                <span className="font-medium">
                  {currentProfile.history_pf_score?.toFixed(1) || 0} <span className="text-gray-400">/ 40</span>
                </span>
              </div>
              <div className="flex justify-between text-gray-400 text-xs pt-1 border-t">
                <span>近期PF / 历史PF</span>
                <span>
                  {currentProfile.recent_pf?.toFixed(2) || 0} / {currentProfile.history_pf?.toFixed(2) || 0}
                </span>
              </div>
            </div>
          </div>
          {/* 可信度因子 */}
          <div className="border rounded-lg p-4">
            <h4 className="font-medium text-gray-900 mb-3 flex items-center gap-2">
              <span className="w-3 h-3 bg-blue-500 rounded-full"></span>
              可信度{' '}
              <span className="text-blue-600 font-bold">{currentProfile.credibility_factor?.toFixed(3) || 1}</span>
            </h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">本市场样本数</span>
                <span className="font-medium">{currentProfile.sample_count || 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">本市场投入</span>
                <span className="font-medium">${((currentProfile.market_invested || 0) / 1000).toFixed(1)}K</span>
              </div>
              <div className="flex justify-between text-gray-400 text-xs pt-1 border-t">
                <span>范围</span>
                <span>0.3 - 1.0</span>
              </div>
            </div>
          </div>
          {/* Gini因子 */}
          <div className="border rounded-lg p-4">
            <h4 className="font-medium text-gray-900 mb-3 flex items-center gap-2">
              <span className="w-3 h-3 bg-green-500 rounded-full"></span>
              Gini <span className="text-green-600 font-bold">{currentProfile.gini_factor?.toFixed(3) || 1}</span>
            </h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Gini系数</span>
                <span className={`font-medium ${(currentProfile.gini || 0) > 0.6 ? 'text-orange-600' : ''}`}>
                  {currentProfile.gini?.toFixed(2) || 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">盈利分布</span>
                <span className="font-medium">
                  {(currentProfile.gini || 0) < 0.3 ? '均匀' : (currentProfile.gini || 0) < 0.6 ? '正常' : '集中'}
                </span>
              </div>
              <div className="flex justify-between text-gray-400 text-xs pt-1 border-t">
                <span>范围</span>
                <span>0.85 - 1.05</span>
              </div>
            </div>
          </div>
          {/* 剥头皮因子 */}
          <div className="border rounded-lg p-4">
            <h4 className="font-medium text-gray-900 mb-3 flex items-center gap-2">
              <span className="w-3 h-3 bg-orange-500 rounded-full"></span>
              剥头皮{' '}
              <span
                className={`font-bold ${
                  ((currentProfile as any).scalping_factor || 1) < 0.8 ? 'text-red-600' : 'text-orange-600'
                }`}
              >
                {(currentProfile as any).scalping_factor?.toFixed(3) || 1}
              </span>
            </h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">平均盈利ROI</span>
                <span className={`font-medium ${((currentProfile as any).avg_win_roi || 0) < 5 ? 'text-red-600' : ''}`}>
                  {(currentProfile as any).avg_win_roi?.toFixed(1) || 0}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">类型</span>
                <span className="font-medium">
                  {((currentProfile as any).scalping_factor || 1) >= 1
                    ? '正常'
                    : ((currentProfile as any).scalping_factor || 1) >= 0.6
                    ? '轻度剥头皮'
                    : '剥头皮'}
                </span>
              </div>
              <div className="flex justify-between text-gray-400 text-xs pt-1 border-t">
                <span>范围</span>
                <span>0.3 - 1.0</span>
              </div>
            </div>
          </div>
          {/* 胜率因子 */}
          <div className="border rounded-lg p-4">
            <h4 className="font-medium text-gray-900 mb-3 flex items-center gap-2">
              <span className="w-3 h-3 bg-red-500 rounded-full"></span>
              胜率{' '}
              <span
                className={`font-bold ${
                  ((currentProfile as any).win_rate_factor || 1) > 1.05
                    ? 'text-green-600'
                    : ((currentProfile as any).win_rate_factor || 1) < 0.9
                    ? 'text-red-600'
                    : 'text-red-600'
                }`}
              >
                {(currentProfile as any).win_rate_factor?.toFixed(3) || 1}
              </span>
            </h4>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">原始胜率</span>
                <span className="font-medium">{currentProfile.market_win_rate?.toFixed(1) || 0}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">真实胜率</span>
                <span className="font-medium">{(currentProfile as any).true_win_rate?.toFixed(1) || 0}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">类型</span>
                <span className="font-medium">
                  {((currentProfile as any).win_rate_factor || 1) >= 1.05
                    ? '优秀'
                    : ((currentProfile as any).win_rate_factor || 1) >= 1.0
                    ? '良好'
                    : ((currentProfile as any).win_rate_factor || 1) >= 0.9
                    ? '平庸'
                    : '较差'}
                </span>
              </div>
              <div className="flex justify-between text-gray-400 text-xs pt-1 border-t">
                <span>范围</span>
                <span>0.8 - 1.1</span>
              </div>
            </div>
          </div>
        </div>
        {/* 补充统计 */}
        <div className="mt-4 pt-4 border-t grid grid-cols-5 gap-4 text-sm">
          <div className="text-center">
            <p className="text-gray-500">重仓单数(TOP80%)</p>
            <p className="font-bold text-gray-900">{currentProfile.heavy_trades_count || 0}</p>
          </div>
          <div className="text-center">
            <p className="text-gray-500">样本数(limit50)</p>
            <p className="font-bold text-gray-900">{currentProfile.sample_count || 0}</p>
          </div>
          <div className="text-center">
            <p className="text-gray-500">原始胜率</p>
            <p className="font-bold text-gray-900">{currentProfile.market_win_rate?.toFixed(1) || 0}%</p>
          </div>
          <div className="text-center">
            <p className="text-gray-500">真实胜率</p>
            <p className="font-bold text-gray-900">{(currentProfile as any).true_win_rate?.toFixed(1) || 0}%</p>
          </div>
          <div className="text-center">
            <p className="text-gray-500">更新时间</p>
            <p className="font-medium text-gray-600 text-xs">{currentProfile.last_updated_at?.slice(0, 10) || '-'}</p>
          </div>
        </div>
      </div>

      {/* Historical PnL 图表 */}
      <div className="bg-white rounded-lg shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold text-gray-900">Historical PnL</h3>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-500">市场:</span>
            <select
              value={pnlMarket}
              onChange={(e) => setPnlMarket(e.target.value)}
              className="px-3 py-1 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="all">全部体育</option>
              {markets.map((market: string) => (
                <option key={market} value={market}>
                  {market}
                </option>
              ))}
            </select>
          </div>
        </div>
        {/* PnL 汇总 */}
        {pnlData?.summary && (
          <div className="grid grid-cols-4 gap-4 mb-4">
            <div className="text-center">
              <p className="text-sm text-gray-500">总盈亏</p>
              <p
                className={`text-lg font-bold ${
                  (pnlData.summary.totalPnl || 0) >= 0 ? 'text-green-600' : 'text-red-600'
                }`}
              >
                {(pnlData.summary.totalPnl || 0) >= 0 ? '+' : ''}${((pnlData.summary.totalPnl || 0) / 1000).toFixed(1)}K
              </p>
            </div>
            <div className="text-center">
              <p className="text-sm text-gray-500">总投入</p>
              <p className="text-lg font-bold text-gray-900">
                ${((pnlData.summary.totalInvested || 0) / 1000).toFixed(1)}K
              </p>
            </div>
            <div className="text-center">
              <p className="text-sm text-gray-500">ROI</p>
              <p className={`text-lg font-bold ${(pnlData.summary.roi || 0) >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                {(pnlData.summary.roi || 0) >= 0 ? '+' : ''}
                {(pnlData.summary.roi || 0).toFixed(1)}%
              </p>
            </div>
            <div className="text-center">
              <p className="text-sm text-gray-500">持仓数</p>
              <p className="text-lg font-bold text-gray-900">{pnlData.summary.positionsCount || 0}</p>
            </div>
          </div>
        )}
        {/* 图表 */}
        {pnlLoading ? (
          <div className="flex items-center justify-center h-[300px]">
            <RefreshCw className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : (
          <HistoricalPnLChart data={pnlData?.data || []} height={300} />
        )}
        {/* ROI 分布直方图 */}
        <div className="mt-6 pt-4 border-t border-gray-100">
          <h4 className="text-sm font-medium text-gray-700 mb-3">单笔 ROI 分布</h4>
          <ROIDistributionChart positions={pnlPositions} height={180} />
        </div>
      </div>

      {/* 历史持仓 */}
      <div className="bg-white rounded-lg shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold text-gray-900">
            历史持仓{' '}
            <span className="text-sm font-normal text-gray-500">
              （共 {allPositions.length} 条，显示 {positions.length} 条）
            </span>
          </h3>

          {/* 市场筛选 */}
          {markets.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-gray-500">市场:</span>
              <select
                value={selectedMarket}
                onChange={(e) => setSelectedMarket(e.target.value)}
                className="px-3 py-1 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-primary-500"
              >
                <option value="all">全部 ({allPositions.length})</option>
                {markets.map((market: string) => {
                  const count = allPositions.filter((p: any) => p.tags?.includes(market)).length
                  const profile = profiles.find((p: any) => p.market === market)
                  return (
                    <option key={market} value={market}>
                      {market} ({count}) - Score: {profile?.smart_score?.toFixed(1) || '-'}
                    </option>
                  )
                })}
              </select>
            </div>
          )}
        </div>

        {positions.length === 0 ? (
          <p className="text-center text-gray-500 py-8">暂无历史持仓数据</p>
        ) : (
          <table className="w-full divide-y divide-gray-200 table-fixed">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-2 py-2 text-center text-xs font-medium text-gray-500" style={{ width: '32px' }}>
                  #
                </th>
                <th className="px-2 py-2 text-left text-xs font-medium text-gray-500" style={{ width: '56px' }}>
                  时间
                </th>
                <th className="px-2 py-2 text-left text-xs font-medium text-gray-500" style={{ width: '30%' }}>
                  比赛
                </th>
                <th className="px-2 py-2 text-left text-xs font-medium text-gray-500" style={{ width: '30%' }}>
                  方向
                </th>
                <th className="px-2 py-2 text-right text-xs font-medium text-gray-500" style={{ width: '64px' }}>
                  投入
                </th>
                <th className="px-2 py-2 text-right text-xs font-medium text-gray-500" style={{ width: '56px' }}>
                  盈亏
                </th>
                <th className="px-2 py-2 text-right text-xs font-medium text-gray-500" style={{ width: '52px' }}>
                  ROI
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {positions.map((pos: any, idx: number) => {
                const roi = pos.invested_usd > 0 ? (pos.overall_gain_usd / pos.invested_usd) * 100 : 0
                const formatEventTime = (time?: string) => {
                  if (!time) return '-'
                  try {
                    return new Date(time).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
                  } catch {
                    return time.split('T')[0]?.slice(5) || '-'
                  }
                }
                return (
                  <tr key={idx} className="hover:bg-gray-50">
                    <td className="px-2 py-2 text-xs text-center text-gray-500">{idx + 1}</td>
                    <td className="px-2 py-2 text-xs text-gray-600">{formatEventTime(pos.event_time)}</td>
                    <td className="px-2 py-2 text-xs text-gray-900">
                      <div className="truncate" title={pos.event_title || '-'}>
                        {pos.event_title || '-'}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-xs text-gray-700">
                      <div className="truncate" title={pos.question || '-'}>
                        {pos.question || '-'}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-xs text-right text-gray-900">
                      {pos.invested_usd?.toFixed(0) || 0}
                      {(pos.current_value || 0) > 2 && <span className="text-orange-500 ml-0.5">(A)</span>}
                    </td>
                    <td
                      className={`px-2 py-2 text-xs text-right font-medium ${
                        pos.overall_gain_usd >= 0 ? 'text-green-600' : 'text-red-600'
                      }`}
                    >
                      {Math.abs(pos.overall_gain_usd || 0).toFixed(0)}
                    </td>
                    <td
                      className={`px-2 py-2 text-xs text-right font-medium ${
                        roi >= 0 ? 'text-green-600' : 'text-red-600'
                      }`}
                    >
                      {Math.abs(roi).toFixed(1)}%
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
