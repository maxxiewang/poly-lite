'use client'
import { useState, useMemo } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, RefreshCw, ExternalLink, ChevronDown, ChevronUp } from 'lucide-react'
import Link from 'next/link'
import { formatNumber } from '@/utils/formatters'
import { MARKETS } from '@/config/markets'
import { getDirection } from '@/utils/direction-parser'

// 检查 tags 是否匹配市场
const matchesMarket = (tags: string, market: string): boolean => {
  const marketConfig = MARKETS.find((m) => m.id === market)
  const tagList = marketConfig?.tags || [market]
  return tagList.some((tag) => tags.includes(tag))
}

export default function MobileProfileDetailPage() {
  const params = useParams()
  const router = useRouter()
  const traderId = params.id as string
  const [selectedMarket, setSelectedMarket] = useState<string>('all')
  const [expandedProfile, setExpandedProfile] = useState<string | null>(null)
  const { data, isLoading } = useQuery({
    queryKey: ['profile', traderId],
    queryFn: async () => {
      const res = await fetch(`/api/profiles/${traderId}`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })
  const profiles = useMemo(() => data?.profiles || [], [data?.profiles])
  const topProfile = data?.top_profile
  const allPositions = useMemo(() => data?.positions || [], [data?.positions])
  // 过滤持仓
  const positions = useMemo(() => {
    let filtered =
      selectedMarket === 'all'
        ? allPositions
        : allPositions.filter((pos: any) => matchesMarket(pos.tags || '', selectedMarket))
    return filtered.sort((a: any, b: any) => (b.event_time || '').localeCompare(a.event_time || ''))
  }, [allPositions, selectedMarket])
  // 等级颜色
  const getLevelColor = (level: string) => {
    switch (level) {
      case 'ELITE':
        return 'bg-red-100 text-red-700'
      case 'SHARP':
        return 'bg-blue-100 text-blue-700'
      case 'SKILLED':
        return 'bg-green-100 text-green-700'
      case 'AVERAGE':
        return 'bg-yellow-100 text-yellow-700'
      default:
        return 'bg-gray-100 text-gray-600'
    }
  }
  const getScoreColor = (score: number) => {
    if (score >= 70) return 'text-red-600'
    if (score >= 55) return 'text-blue-600'
    if (score >= 40) return 'text-green-600'
    if (score >= 25) return 'text-yellow-600'
    return 'text-gray-500'
  }
  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* 顶部固定 */}
      <div className="bg-white px-4 py-3 border-b">
        <div className="flex items-center gap-3">
          <button onClick={() => router.back()} className="p-1 -ml-1">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-base font-semibold truncate flex-1">用户详情</h1>
        </div>
      </div>
      {/* 内容区 */}
      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <div className="flex items-center justify-center h-40">
            <RefreshCw className="w-6 h-6 animate-spin text-primary-600" />
          </div>
        ) : !topProfile ? (
          <div className="text-center py-12 text-gray-500">
            <p>用户画像不存在</p>
            <p className="text-xs mt-2">请先在比赛详情页采集该用户</p>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            {/* 用户信息卡片 */}
            <div className="bg-white rounded-xl p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex-1 min-w-0">
                  <h2 className="text-lg font-bold text-gray-900 truncate">{topProfile.trader_name || '匿名用户'}</h2>
                  <p className="text-xs text-gray-400 font-mono truncate mt-0.5">{traderId}</p>
                </div>
                <div className="flex items-center gap-2 ml-3">
                  <a
                    href={`https://polymarket.com/profile/${traderId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 bg-gray-100 rounded-lg"
                  >
                    <ExternalLink className="w-4 h-4 text-gray-600" />
                  </a>
                </div>
              </div>
              {/* 最佳市场 */}
              <div className="mt-3 pt-3 border-t flex items-center justify-between">
                <span className="text-sm text-gray-500">最佳市场</span>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{topProfile.market}</span>
                  <span className={`px-2 py-0.5 text-xs font-bold rounded ${getLevelColor(topProfile.smart_level)}`}>
                    {topProfile.smart_score?.toFixed(0)}
                  </span>
                </div>
              </div>
            </div>
            {/* 各市场画像 */}
            <div className="bg-white rounded-xl shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-gray-50 border-b">
                <span className="text-sm font-medium">各市场 Smart Score ({profiles.length})</span>
              </div>
              <div className="divide-y divide-gray-100">
                {profiles.map((p: any) => (
                  <div key={p.market} className="px-4 py-3">
                    <div
                      className="flex items-center justify-between cursor-pointer"
                      onClick={() => setExpandedProfile(expandedProfile === p.market ? null : p.market)}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{p.market}</span>
                        <span className={`px-2 py-0.5 text-xs font-bold rounded ${getLevelColor(p.smart_level)}`}>
                          {p.smart_score?.toFixed(0)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-sm ${p.market_gain >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                          {p.market_gain >= 0 ? '+' : ''}${Math.round(p.market_gain / 1000)}K
                        </span>
                        {expandedProfile === p.market ? (
                          <ChevronUp className="w-4 h-4 text-gray-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-gray-400" />
                        )}
                      </div>
                    </div>
                    {/* 展开详情 */}
                    {expandedProfile === p.market && (
                      <div className="mt-3 pt-3 border-t grid grid-cols-2 gap-3 text-sm">
                        <div className="flex justify-between">
                          <span className="text-gray-500">胜率</span>
                          <span className="font-medium">{p.market_win_rate?.toFixed(1) || 0}%</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">盈亏比</span>
                          <span className="font-medium">{p.recent_pf?.toFixed(2) || 0}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">投入</span>
                          <span className="font-medium">${Math.round(p.market_invested / 1000)}K</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">持仓数</span>
                          <span className="font-medium">{p.market_positions_count}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">重仓</span>
                          <span className="font-medium">{p.heavy_trades_count || 0}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">可信度</span>
                          <span className="font-medium">{p.credibility_factor?.toFixed(2) || 1}</span>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
            {/* 持仓列表 */}
            <div className="bg-white rounded-xl shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-gray-50 border-b flex items-center justify-between">
                <span className="text-sm font-medium">持仓记录 ({positions.length})</span>
                <select
                  value={selectedMarket}
                  onChange={(e) => setSelectedMarket(e.target.value)}
                  className="text-xs border rounded px-2 py-1"
                >
                  <option value="all">全部市场</option>
                  {profiles.map((p: any) => (
                    <option key={p.market} value={p.market}>
                      {p.market}
                    </option>
                  ))}
                </select>
              </div>
              {positions.length === 0 ? (
                <div className="p-6 text-center text-gray-500 text-sm">暂无持仓数据</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {positions.slice(0, 20).map((pos: any, idx: number) => {
                    const roi = pos.invested_usd > 0 ? (pos.overall_gain_usd / pos.invested_usd) * 100 : 0
                    const isSettled = (pos.current_value || 0) <= 2
                    return (
                      <Link key={idx} href={`/m/event/${pos.event_id}`} className="block px-4 py-3 active:bg-gray-50">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-gray-900 truncate flex-1">
                            {pos.event_title || pos.question}
                          </span>
                          <span className={`text-xs ml-2 ${isSettled ? 'text-gray-400' : 'text-primary-600'}`}>
                            {isSettled ? '已结算' : '进行中'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between mt-1">
                          <span className="text-xs text-gray-500">
                            {getDirection(pos.question, pos.event_title || '') || pos.question}
                          </span>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="text-gray-600">${formatNumber(pos.invested_usd)}</span>
                            <span className={roi >= 0 ? 'text-emerald-600' : 'text-red-600'}>
                              {roi >= 0 ? '+' : ''}
                              {roi.toFixed(0)}%
                            </span>
                          </div>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
              {positions.length > 20 && (
                <div className="px-4 py-2 text-center text-xs text-gray-400 border-t">仅显示前 20 条</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
