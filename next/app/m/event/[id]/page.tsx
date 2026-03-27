'use client'
import { useState, useEffect, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, RefreshCw, Users, Sparkles, Radio, Zap, TrendingUp } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { formatNumber, formatAmountCompact } from '@/utils/formatters'
import { identifyMarket, getMarketConfig } from '@/config/markets'
import { getDirectionDisplay, getDirectionType } from '@/utils/direction-parser'

interface Position {
  trader_id: string
  trader_name?: string
  question: string
  current_value: number
  invested_usd: number
  overall_gain_usd: number
  smart_score?: number
  smart_level?: string
  smart_label?: string
  arbitrage_level?: string
  confidence_ratio?: number
}

export default function MobileEventDetailPage() {
  const params = useParams()
  const router = useRouter()
  const eventId = params.id as string
  const [isSyncing, setIsSyncing] = useState(false)
  const [isCollecting, setIsCollecting] = useState(false)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [isSyncingSmartMoney, setIsSyncingSmartMoney] = useState(false)
  const [hideArbitrage, setHideArbitrage] = useState(true)
  const [hideBilateral, setHideBilateral] = useState(true)
  const [autoSynced, setAutoSynced] = useState(false)
  const [radarEliteOnly, setRadarEliteOnly] = useState(true)
  const [hideSmallSmartMoney, setHideSmallSmartMoney] = useState(true)
  const [smartScoreSort, setSmartScoreSort] = useState<'asc' | 'desc' | null>(null)
  // 获取比赛详情
  const { data: eventData, isLoading: eventLoading } = useQuery({
    queryKey: ['event', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })
  // 获取持仓
  const {
    data: positionsData,
    isLoading: positionsLoading,
    refetch,
  } = useQuery({
    queryKey: ['event-positions', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/positions?limit=50`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })
  // 获取 AI 分析结果
  const { data: analysisData, refetch: refetchAnalysis } = useQuery({
    queryKey: ['event-analysis', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/analyze`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })
  // 获取雷达持仓
  const { data: radarData } = useQuery({
    queryKey: ['event-radar-positions', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/radar-positions`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
    staleTime: 5 * 60 * 1000,
  })
  // 获取聪明钱持仓
  const { data: smartMoneyData, refetch: refetchSmartMoney } = useQuery({
    queryKey: ['event-smart-money', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/smart-money/${eventId}`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
    staleTime: 1 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  })
  // 获取实时价格
  const { data: priceData } = useQuery({
    queryKey: ['event-prices', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/prices`)
      if (!res.ok) return null
      return res.json()
    },
    staleTime: 30 * 1000,
    refetchInterval: 60 * 1000,
  })
  const event = eventData?.event || eventData
  const allPositions: Position[] = positionsData?.positions || []
  const stats = positionsData?.stats
  // 同步持仓
  const handleSync = useCallback(async () => {
    setIsSyncing(true)
    try {
      await fetch(`/api/events/${eventId}/sync-positions`, { method: 'POST' })
      await refetch()
    } catch {
      toast.error('同步失败')
    } finally {
      setIsSyncing(false)
    }
  }, [eventId, refetch])
  // 采集TOP持仓者
  const handleCollect = async () => {
    setIsCollecting(true)
    try {
      const res = await fetch(`/api/events/${eventId}/collect-top-holders?limit=30`, { method: 'POST' })
      const result = await res.json()
      const { success_count = 0, fail_count = 0 } = result || {}
      toast.success(`采集完成：成功 ${success_count}，失败 ${fail_count}`)
      refetch()
    } catch {
      toast.error('采集失败')
    } finally {
      setIsCollecting(false)
    }
  }
  // AI 分析
  const handleAnalyze = async () => {
    setIsAnalyzing(true)
    try {
      const res = await fetch(`/api/events/${eventId}/analyze`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || 'AI 分析失败')
        return
      }
      toast.success('分析完成')
      refetchAnalysis()
    } catch {
      toast.error('AI 分析失败')
    } finally {
      setIsAnalyzing(false)
    }
  }
  // 聪明钱采集（批量采集该市场所有即将开赛的比赛）
  const handleSyncSmartMoney = async () => {
    const market = identifyMarket(event?.tags || '')
    if (!market || market === 'Unknown') {
      toast.error('无法识别市场类型')
      return
    }
    setIsSyncingSmartMoney(true)
    try {
      const res = await fetch(`/api/events/${eventId}/sync-smart-money`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market }),
      })
      const result = await res.json()
      if (!res.ok) {
        toast.error(result.error || '采集失败')
        return
      }
      toast.success(
        `${market} 采集完成: ${result.eventsCount} 场比赛, ${result.usersCount} 用户, ${result.positionsCount} 条持仓`
      )
      refetchSmartMoney()
    } catch {
      toast.error('聪明钱采集失败')
    } finally {
      setIsSyncingSmartMoney(false)
    }
  }
  // 自动同步
  useEffect(() => {
    if (!positionsLoading && allPositions.length === 0 && !autoSynced && !isSyncing) {
      setAutoSynced(true)
      handleSync()
    }
  }, [positionsLoading, allPositions.length, autoSynced, isSyncing, handleSync])
  const positionsWithIndex = allPositions.map((pos, index) => ({
    ...pos,
    originalIndex: index + 1,
  }))

  const positions = positionsWithIndex.filter((pos) => {
    if (hideArbitrage && (pos.arbitrage_level === 'EXTREME' || pos.arbitrage_level === 'HIGH')) {
      return false
    }
    if (hideBilateral && (pos as any).arbitrage_intensity === 30) {
      return false
    }
    return true
  })

  const sortedPositions = smartScoreSort
    ? [...positions].sort((a, b) => {
        const aScore = a.smart_score ?? -1
        const bScore = b.smart_score ?? -1
        return smartScoreSort === 'asc' ? aScore - bScore : bScore - aScore
      })
    : positions
  const arbitrageCount = allPositions.filter(
    (p) => p.arbitrage_level === 'EXTREME' || p.arbitrage_level === 'HIGH'
  ).length
  const bilateralCount = allPositions.filter((pos) => (pos as any).arbitrage_intensity === 30).length
  // 市场类型
  const marketId = event?.tags ? identifyMarket(event.tags) : null
  const marketConfig = marketId ? getMarketConfig(marketId) : null
  // 等级颜色
  const getLevelColor = (level?: string) => {
    switch (level) {
      case 'ELITE':
        return 'bg-red-100 text-red-700'
      case 'SHARP':
        return 'bg-blue-100 text-blue-700'
      case 'SKILLED':
        return 'bg-green-100 text-green-700'
      default:
        return 'bg-gray-100 text-gray-600'
    }
  }
  // 分数徽章颜色
  const getScoreBadge = (score?: number | null) => {
    if (score === null || score === undefined) return 'bg-gray-100 text-gray-400'
    if (score >= 70) return 'bg-red-100 text-red-700' // ELITE
    if (score >= 55) return 'bg-blue-100 text-blue-700' // SHARP
    if (score >= 40) return 'bg-green-100 text-green-700' // SKILLED
    if (score >= 25) return 'bg-yellow-100 text-yellow-700' // AVERAGE
    if (score >= 10) return 'bg-orange-100 text-orange-700' // WEAK
    return 'bg-gray-100 text-gray-400'
  }
  // 置信度颜色
  const getConfidenceColor = (ratio?: number) => {
    if (!ratio) return 'text-gray-400'
    if (ratio >= 2) return 'text-red-600 font-medium'
    if (ratio >= 0.7) return 'text-gray-700'
    return 'text-gray-400'
  }
  // 格式化时间（接口已返回北京时间）
  const formatTime = (enddate: string) => {
    if (!enddate) return ''
    try {
      const t = new Date(enddate.replace(' ', 'T'))
      if (isNaN(t.getTime())) return ''
      const m = String(t.getMonth() + 1)
      const d = String(t.getDate())
      const h = String(t.getHours()).padStart(2, '0')
      const min = String(t.getMinutes()).padStart(2, '0')
      return `${m}月${d}日 ${h}:${min}`
    } catch {
      return ''
    }
  }
  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* 顶部固定 */}
      <div className="bg-white px-4 py-3 border-b">
        <div className="flex items-center gap-3">
          <button onClick={() => router.back()} className="p-1 -ml-1">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-base font-semibold truncate flex-1">比赛详情</h1>
        </div>
      </div>
      {/* 内容区 */}
      <div className="flex-1 overflow-auto p-4 space-y-3">
        {eventLoading ? (
          <div className="flex items-center justify-center h-40">
            <RefreshCw className="w-6 h-6 animate-spin text-primary-600" />
          </div>
        ) : !event ? (
          <div className="text-center py-8 text-gray-500">比赛不存在</div>
        ) : (
          <>
            {/* 比赛信息卡片 */}
            <div className="bg-white rounded-xl p-4 shadow-sm">
              <div className="flex items-center gap-3">
                {event.icon && (
                  <a
                    href={
                      event.slug
                        ? `https://polymarket.com/event/${event.slug}`
                        : `https://polymarketanalytics.com/markets/${eventId}#positions`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={event.icon} alt="" className="w-14 h-14 rounded-lg object-cover active:opacity-70" />
                  </a>
                )}
                <div className="flex-1 min-w-0">
                  <h2 className="text-sm font-medium text-gray-900">{event.title}</h2>
                  <div className="flex items-center gap-2 mt-2 text-xs text-gray-500 flex-wrap">
                    {marketConfig && (
                      <span className={`px-1.5 py-0.5 text-xs font-medium rounded ${marketConfig.color}`}>
                        {marketConfig.id}
                      </span>
                    )}
                    <span>{formatTime(event.enddate_display || event.enddate)}</span>
                    <span>${formatNumber(event.volume)}</span>
                  </div>
                </div>
              </div>
              {/* 价格条 */}
              {priceData?.market && (
                <div className="mt-3 pt-3 border-t">
                  {(() => {
                    const question = priceData.market.question
                    const outcomes = priceData.market.outcomes
                    const prices = priceData.market.prices
                    const c1 = Math.round(parseFloat(prices[0] || '0') * 100)
                    const c2 = Math.round(parseFloat(prices[1] || '0') * 100)
                    const shortName = (name: string) => {
                      if (name.length <= 6) return name
                      return name.split(' ')[0].slice(0, 6)
                    }
                    return (
                      <>
                        {question && (
                          <div className="text-xs text-gray-600 text-right mb-2" title={question}>
                            {question}
                          </div>
                        )}
                        <div className="flex items-center justify-center gap-2 px-3 py-2 rounded-md">
                          {priceData.live && <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse" />}
                          <span className="text-xs text-green-700 truncate max-w-16" title={outcomes[0]}>
                            {shortName(outcomes[0])}
                          </span>
                          <span className="text-base font-bold text-green-600">{c1}¢</span>
                          <div className="w-28 h-3 bg-gray-200 rounded-full overflow-hidden flex">
                            <div className="h-full bg-green-500" style={{ width: `${c1}%` }} />
                            <div className="h-full bg-red-400" style={{ width: `${c2}%` }} />
                          </div>
                          <span className="text-base font-bold text-red-500">{c2}¢</span>
                          <span className="text-xs text-red-600 truncate max-w-16" title={outcomes[1]}>
                            {shortName(outcomes[1])}
                          </span>
                        </div>
                      </>
                    )
                  })()}
                </div>
              )}
              {/* 操作按钮 */}
              <div className="flex items-center gap-2 mt-3 pt-3 border-t">
                <button
                  onClick={handleSync}
                  disabled={isSyncing}
                  className="flex-1 flex items-center justify-center gap-1 py-2 text-sm bg-primary-600 text-white rounded-lg active:bg-primary-700"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                  刷新数据
                </button>
                <button
                  onClick={handleCollect}
                  disabled={isCollecting}
                  className="flex-1 flex items-center justify-center gap-1 py-2 text-sm bg-green-600 text-white rounded-lg active:bg-green-700"
                >
                  {isCollecting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
                  采集TOP30
                </button>
              </div>
            </div>
            {/* AI 分析结果 */}
            <div className="bg-white rounded-xl shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-purple-50 border-b flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-purple-600" />
                  <span className="text-sm font-medium text-purple-900">AI 分析</span>
                  {analysisData?.exists && analysisData.created_at && (
                    <span className="text-xs text-purple-500">
                      {new Date(analysisData.created_at + 'Z').toLocaleString('zh-CN', {
                        timeZone: 'Asia/Shanghai',
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </div>
                <button
                  onClick={handleAnalyze}
                  disabled={isAnalyzing}
                  className="text-xs text-purple-600 active:text-purple-800"
                >
                  {isAnalyzing ? '分析中...' : analysisData?.exists ? '🔄 重新分析' : '🚀 开始分析'}
                </button>
              </div>
              <div className="p-3">
                {analysisData?.exists ? (
                  <div className="space-y-2">
                    {/* 多模型结果展示 */}
                    {(analysisData.results || [{ ...analysisData.result, model_name: 'unknown' }]).map(
                      (r: any, idx: number) => {
                        // 根据模型名称选择不同的颜色
                        const modelColors: Record<string, string> = {
                          claude: 'bg-orange-100 text-orange-700',
                          mimo: 'bg-cyan-100 text-cyan-700',
                          minimax: 'bg-blue-100 text-blue-700',
                        }
                        const modelKey = Object.keys(modelColors).find((k) => r.model_name?.toLowerCase().includes(k))
                        const colorClass = modelKey ? modelColors[modelKey] : 'bg-purple-100 text-purple-700'

                        return (
                          <div key={idx} className="border border-gray-200 rounded-lg p-3">
                            {/* 模型名称 */}
                            <div className="flex items-center gap-2 mb-2">
                              <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded ${colorClass}`}>
                                {r.model_name}
                              </span>
                              {r.duration_ms && (
                                <span className="text-[10px] text-gray-400">{(r.duration_ms / 1000).toFixed(1)}s</span>
                              )}
                            </div>
                            {/* 推荐结果 */}
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                  r.recommend ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
                                }`}
                              >
                                {r.recommend ? '✅ BET' : '⏸️ SKIP'}
                              </span>
                              {r.recommend && (
                                <>
                                  <span className="px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded text-[10px] font-medium">
                                    {r.direction}
                                  </span>
                                  <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 rounded text-[10px]">
                                    {r.market_type}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                      r.confidence >= 70
                                        ? 'bg-green-100 text-green-700'
                                        : r.confidence >= 50
                                        ? 'bg-yellow-100 text-yellow-700'
                                        : 'bg-gray-100 text-gray-600'
                                    }`}
                                  >
                                    {r.confidence}%
                                  </span>
                                </>
                              )}
                            </div>
                            {/* 分析摘要 */}
                            <div className="bg-gray-50 rounded-lg p-2 mt-2">
                              <p className="text-xs text-gray-700 leading-relaxed">{r.analysis_summary}</p>
                              {r.risk_warning && <p className="text-xs text-orange-600 mt-1">⚠️ {r.risk_warning}</p>}
                            </div>
                          </div>
                        )
                      }
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-gray-500 text-center py-2">暂无分析，点击「开始分析」</div>
                )}
              </div>
            </div>
            {/* 雷达持仓 */}
            <div className="bg-red-50 rounded-xl shadow-sm overflow-hidden border border-red-100">
              <div className="px-4 py-3 bg-red-100 border-b border-red-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Radio className="w-4 h-4 text-red-600" />
                  <span className="text-sm font-bold text-red-900">雷达持仓</span>
                </div>
                <label className="flex items-center gap-1.5 text-xs text-red-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={radarEliteOnly}
                    onChange={(e) => setRadarEliteOnly(e.target.checked)}
                    className="w-4 h-4 rounded border-red-300 text-red-600 focus:ring-red-500"
                  />
                  仅ELITE
                  {radarData?.positions?.length > 0 && (
                    <span className="text-red-600 font-medium">
                      (
                      {radarEliteOnly
                        ? radarData.positions.filter((p: any) => p.smart_score >= 70).length
                        : radarData.positions.length}
                      /{radarData.positions.length})
                    </span>
                  )}
                </label>
              </div>
              {radarData?.positions?.length > 0 ? (
                <div className="divide-y divide-red-100">
                  {radarData.positions
                    .filter((p: any) => !radarEliteOnly || p.smart_score >= 70)
                    .map((pos: any, idx: number) => {
                      return (
                        <Link
                          key={`radar-${pos.trader_id}-${idx}`}
                          href={`/m/profiles/${pos.trader_id}`}
                          className={`flex items-center gap-2 px-4 py-3 ${
                            pos.smart_score >= 70 ? 'bg-red-50' : 'bg-white'
                          } active:bg-red-100`}
                        >
                          <span
                            className={`px-2 py-1 text-xs font-bold rounded w-8 text-center ${getScoreBadge(
                              pos.smart_score
                            )}`}
                          >
                            {pos.smart_score?.toFixed(0) || '--'}
                          </span>
                          <div className="flex-1 min-w-0 overflow-hidden">
                            <div className="flex items-center gap-1">
                              <span className="text-sm font-medium text-gray-900 truncate">
                                {pos.trader_name || `${pos.trader_id.slice(0, 6)}...${pos.trader_id.slice(-4)}`}
                              </span>
                              <span className="px-1 py-0.5 text-[10px] bg-gray-100 text-gray-600 rounded flex-shrink-0">
                                {pos.smart_label}
                              </span>
                            </div>
                            <p className="text-xs text-gray-500 break-words block">
                            {(() => {
                              const direction = getDirectionDisplay(pos.question, event?.title || '')
                              const type = getDirectionType(pos.question, event?.title || '')
                              const colorClass = 
                                type === 'success' ? 'bg-green-600 text-white' :
                                type === 'warning' ? 'bg-red-600 text-white' :
                                type === 'danger' ? 'bg-red-100 text-red-700 border border-red-300' :
                                type === 'neutral' ? 'bg-gray-100 text-gray-700 border border-gray-300' :
                                type === 'purple' ? 'bg-purple-600 text-white' :
                                type === 'purple-light' ? 'bg-purple-100 text-purple-700 border border-purple-300' :
                                'bg-green-100 text-green-700 border border-green-300'
                              return (
                                <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium mr-1 ${colorClass}`}>
                                  {direction}
                                </span>
                              )
                            })()}
                            {pos.question}
                          </p>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <div
                              className={
                                pos.smart_score >= 70
                                  ? 'bg-gradient-to-r from-primary-500 to-neo-blue px-2.5 py-1 rounded-lg shadow-neo-sm'
                                  : ''
                              }
                            >
                              <div
                                className={`text-sm font-bold ${
                                  pos.smart_score >= 70 ? 'text-white' : 'text-gray-900'
                                }`}
                              >
                                ${formatNumber(pos.current_value)}
                              </div>
                            </div>
                            <p className={`text-xs ${getConfidenceColor(pos.confidence_ratio)} mt-1`}>
                              {pos.confidence_ratio ? `${pos.confidence_ratio.toFixed(1)}x` : '--'}
                            </p>
                          </div>
                        </Link>
                      )
                    })}
                </div>
              ) : (
                <div className="p-4 text-center text-xs text-red-400">暂无高分用户持仓</div>
              )}
            </div>
            {/* 聪明钱持仓 */}
            <div className="bg-amber-50 rounded-xl shadow-sm overflow-hidden border border-amber-100">
              <div className="px-4 py-3 bg-amber-100 border-b border-amber-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-600" />
                  <span className="text-sm font-bold text-amber-900">聪明钱持仓</span>
                  <button
                    onClick={handleSyncSmartMoney}
                    disabled={isSyncingSmartMoney}
                    className="px-2 py-0.5 text-xs bg-amber-600 text-white rounded hover:bg-amber-700 disabled:opacity-50 flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${isSyncingSmartMoney ? 'animate-spin' : ''}`} />
                    {isSyncingSmartMoney ? '采集中...' : '采集'}
                  </button>
                </div>
                <label className="flex items-center gap-1.5 text-xs text-amber-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hideSmallSmartMoney}
                    onChange={(e) => setHideSmallSmartMoney(e.target.checked)}
                    className="w-4 h-4 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                  />
                  隐藏小额(&lt;$10)
                  {smartMoneyData?.positions?.length > 0 && hideSmallSmartMoney && (
                    <span className="text-amber-600 font-medium">
                      ({smartMoneyData.positions.filter((p: any) => p.current_value < 10).length})
                    </span>
                  )}
                </label>
              </div>
              {smartMoneyData?.positions?.length > 0 ? (
                <div className="divide-y divide-amber-100">
                  {smartMoneyData.positions
                    .filter((pos: any) => (hideSmallSmartMoney ? pos.current_value >= 10 : true))
                    .map((pos: any, idx: number) => {
                      const sizeHistory = pos.size_history ? pos.size_history.split(';').map(Number) : []
                      const sizeChanged = sizeHistory.length > 1
                      const lastSize = sizeHistory[sizeHistory.length - 1] || pos.size
                      const firstSize = sizeHistory.length > 0 ? sizeHistory[0] : lastSize
                      const sizeChange = lastSize - firstSize
                      const changePercent = firstSize > 0 ? ((sizeChange / firstSize) * 100).toFixed(0) : 0
                      const trendUp = sizeHistory.length > 1 && lastSize >= sizeHistory[0]
                      return (
                        <Link
                          key={`sm-${pos.trader_id}-${pos.asset}-${idx}`}
                          href={`/m/profiles/${pos.trader_id}`}
                          className="flex gap-2 px-4 py-3 bg-white active:bg-amber-50"
                        >
                          <span
                            className={`text-xs font-bold px-1.5 py-0.5 rounded h-fit ${getScoreBadge(
                              pos.smart_score
                            )}`}
                          >
                            {pos.smart_score?.toFixed(0)}
                          </span>
                          <div className="flex-1 min-w-0 overflow-hidden">
                            <div className="flex items-center gap-1">
                              <span className="text-sm font-medium text-gray-900 truncate">
                                {pos.trader_id.slice(0, 8)}
                              </span>
                              {pos.remark && (
                                <span className="text-sm font-bold text-red-600 flex-shrink-0">{pos.remark}</span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500 break-words">
                              {pos.title && <span className="text-gray-600">{pos.title} </span>}
                              {(() => {
                                const direction = getDirectionDisplay(pos.outcome || '', event?.title || '')
                                const type = getDirectionType(pos.outcome || '', event?.title || '')
                                const colorClass = 
                                  type === 'success' ? 'bg-green-600 text-white' :
                                  type === 'warning' ? 'bg-red-600 text-white' :
                                  type === 'danger' ? 'bg-red-100 text-red-700 border border-red-300' :
                                  type === 'neutral' ? 'bg-gray-100 text-gray-700 border border-gray-300' :
                                  type === 'purple' ? 'bg-purple-600 text-white' :
                                  type === 'purple-light' ? 'bg-purple-100 text-purple-700 border border-purple-300' :
                                  'bg-green-100 text-green-700 border border-green-300'
                                return (
                                  <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${colorClass}`}>
                                    {direction}
                                  </span>
                                )
                              })()}
                            </p>
                          </div>
                          <div className="text-right flex-shrink-0 ml-2">
                            <div className="flex items-center justify-end gap-1">
                              <span className={`text-xs font-medium ${getConfidenceColor(pos.confidence_ratio)}`}>
                                [{pos.confidence_ratio ? `${pos.confidence_ratio.toFixed(1)}x` : '--'}]
                              </span>
                              <span className="text-sm font-bold text-gray-900">{formatAmountCompact(pos.size)}</span>
                              {sizeChanged && sizeChange !== 0 && (
                                <span className={`text-xs ${sizeChange > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                  {sizeChange > 0 ? '↑' : '↓'}
                                  {changePercent}%
                                </span>
                              )}
                            </div>
                            <div className="flex items-center justify-end gap-1.5 mt-1">
                              <span className="text-sm font-bold text-green-600">
                                ${formatAmountCompact(pos.current_value)}
                              </span>
                            </div>
                          </div>
                        </Link>
                      )
                    })}
                </div>
              ) : (
                <div className="p-4 text-center text-xs text-amber-400">暂无聪明钱持仓数据</div>
              )}
            </div>
            {/* 持仓列表 */}
            <div className="bg-white rounded-xl shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-gray-50 border-b flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">
                    TOP 持仓者 ({positions.length}/{allPositions.length})
                  </span>
                  <button
                    onClick={() => {
                      if (smartScoreSort === null) {
                        setSmartScoreSort('desc')
                      } else if (smartScoreSort === 'desc') {
                        setSmartScoreSort('asc')
                      } else {
                        setSmartScoreSort(null)
                      }
                    }}
                    className={`flex items-center justify-center w-7 h-7 rounded hover:bg-gray-200 active:bg-gray-300 ${
                      smartScoreSort ? 'text-primary-600' : 'text-gray-400'
                    }`}
                    title="按 Smart Score 排序"
                  >
                    {smartScoreSort === 'asc' ? (
                      <TrendingUp className="w-4 h-4 rotate-180" />
                    ) : (
                      <TrendingUp className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      checked={hideArbitrage}
                      onChange={(e) => setHideArbitrage(e.target.checked)}
                      className="w-4 h-4 rounded border-gray-300"
                    />
                    隐藏套利{arbitrageCount > 0 && <span className="text-red-600">({arbitrageCount})</span>}
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      checked={hideBilateral}
                      onChange={(e) => setHideBilateral(e.target.checked)}
                      className="w-4 h-4 rounded border-gray-300"
                    />
                    隐藏双边{bilateralCount > 0 && <span className="text-red-600">({bilateralCount})</span>}
                  </label>
                </div>
              </div>
              {positionsLoading ? (
                <div className="flex items-center justify-center h-32">
                  <RefreshCw className="w-5 h-5 animate-spin text-primary-600" />
                </div>
              ) : sortedPositions.length === 0 ? (
                <div className="p-6 text-center text-gray-500 text-sm">暂无持仓数据</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {sortedPositions.map((pos) => {
                    const roi = pos.invested_usd > 0 ? (pos.overall_gain_usd / pos.invested_usd) * 100 : 0
                    return (
                      <Link
                        key={`${pos.trader_id}-${pos.originalIndex}`}
                        href={`/m/profiles/${pos.trader_id}`}
                        className="flex items-start gap-2 px-4 py-3 active:bg-gray-50"
                      >
                        {/* 左侧：排名 + 分数 */}
                        <div className="flex items-center gap-2 pt-0.5 shrink-0">
                          <span className="text-xs text-gray-400 w-5 text-center">{pos.originalIndex}</span>
                          <span
                            className={`px-2 py-1 text-xs font-bold rounded w-8 text-center ${
                              pos.smart_score == null ||
                              pos.arbitrage_level === 'EXTREME' ||
                              pos.arbitrage_level === 'HIGH'
                                ? 'bg-gray-100 text-gray-400'
                                : getScoreBadge(pos.smart_score)
                            }`}
                          >
                            {pos.smart_score != null &&
                            pos.arbitrage_level !== 'EXTREME' &&
                            pos.arbitrage_level !== 'HIGH'
                              ? pos.smart_score.toFixed(0)
                              : '--'}
                          </span>
                        </div>

                        {/* 右侧：垂直分层内容区 */}
                        <div className="flex-1 min-w-0 flex flex-col gap-1">
                          {/* 第1行：名字 + 套利标签 */}
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-medium text-gray-900 truncate max-w-[100px]">
                              {pos.trader_name || pos.trader_id.slice(0, 8)}
                            </span>
                            {(pos.arbitrage_level === 'EXTREME' || pos.arbitrage_level === 'HIGH') && (
                              <span className="px-1 py-0.5 text-[10px] bg-red-100 text-red-600 rounded shrink-0">
                                套利
                              </span>
                            )}
                          </div>

                          {/* 第2行：方向标签 + 问题描述（完整显示） */}
                          <div className="flex items-start gap-1.5">
                            {(() => {
                              const direction = getDirectionDisplay(pos.question, event?.title || '')
                              const type = getDirectionType(pos.question, event?.title || '')
                              const colorClass =
                                type === 'success'
                                  ? 'bg-green-600 text-white'
                                  : type === 'warning'
                                  ? 'bg-red-600 text-white'
                                  : type === 'danger'
                                  ? 'bg-red-100 text-red-700 border border-red-300'
                                  : type === 'neutral'
                                  ? 'bg-gray-100 text-gray-700 border border-gray-300'
                                  : type === 'purple'
                                  ? 'bg-purple-600 text-white'
                                  : type === 'purple-light'
                                  ? 'bg-purple-100 text-purple-700 border border-purple-300'
                                  : 'bg-green-100 text-green-700 border border-green-300'
                              return (
                                <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 mt-0.5 ${colorClass}`}>
                                  {direction}
                                </span>
                              )
                            })()}
                            <span className="text-xs text-gray-500 leading-relaxed break-words">
                              {pos.question}
                            </span>
                          </div>

                          {/* 第3行：金额数据横向排列 */}
                          <div className="flex items-center gap-3 text-xs mt-0.5">
                            <span className="text-sm font-medium text-gray-900">${formatNumber(pos.current_value)}</span>
                            <span className={`text-xs ${roi >= 0 ? 'text-emerald-600' : 'text-gray-600'}`}>
                              {roi >= 0 ? '+' : ''}{roi.toFixed(0)}%
                            </span>
                            <span className={`text-xs ${getConfidenceColor(pos.confidence_ratio)}`}>
                              {pos.confidence_ratio ? `${pos.confidence_ratio.toFixed(1)}x` : '--'}
                            </span>
                          </div>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
