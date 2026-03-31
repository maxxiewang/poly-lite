'use client'

import { useState, useEffect, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { RefreshCw, Sparkles, Radio, Download } from 'lucide-react'
import { toast } from 'sonner'
import { eventService } from '@/services/event-service'
import { formatVolume, formatNumber, formatEndDate, formatAmountCompact } from '@/utils/formatters'
import { getDirectionDisplay, getDirectionType } from '@/utils/direction-parser'


interface EventDetailProps {
  eventId: string
}

export function EventDetail({ eventId }: EventDetailProps) {
  const router = useRouter()
  const [isSyncing, setIsSyncing] = useState(false)
  const [isCollecting, setIsCollecting] = useState(false)
  const [autoSynced, setAutoSynced] = useState(false)
  const [hideArbitrage, setHideArbitrage] = useState(true)
  const [hideBilateral, setHideBilateral] = useState(true)
  const [hideMultilateralArbitrage, setHideMultilateralArbitrage] = useState(true)
  const [hideMultilateralNormal, setHideMultilateralNormal] = useState(false)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [isSyncingSmartMoney, setIsSyncingSmartMoney] = useState(false)
  const [radarEliteOnly, setRadarEliteOnly] = useState(true)
  const [hideSmallSmartMoney, setHideSmallSmartMoney] = useState(true)
  const [expandedSmartMoneyTraders, setExpandedSmartMoneyTraders] = useState<Set<string>>(new Set())
  const [sportsPnlSort, setSportsPnlSort] = useState<'asc' | 'desc' | null>(null)
  const [overallPnlSort, setOverallPnlSort] = useState<'asc' | 'desc' | null>(null)
  const [smartScoreSort, setSmartScoreSort] = useState<'asc' | 'desc' | null>(null)

  // 获取历史 AI 分析结果
  const { data: analysisData, refetch: refetchAnalysis } = useQuery({
    queryKey: ['event-analysis', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/analyze`)
      return res.json()
    },
    staleTime: Infinity,
  })
  // 获取实时价格
  const { data: priceData } = useQuery({
    queryKey: ['event-prices', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/prices`)
      if (!res.ok) return null
      return res.json()
    },
    staleTime: 30 * 1000, // 30秒缓存
    refetchInterval: 60 * 1000, // 1分钟自动刷新
  })

  // 获取赛事详情
  const { data: eventData, isLoading: eventLoading } = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => eventService.getEventById(eventId),
    staleTime: Infinity, // 纯缓存
  })

  // 获取持仓信息
  const {
    data: positionsData,
    isLoading: positionsLoading,
    refetch,
  } = useQuery({
    queryKey: ['event-positions', eventId],
    queryFn: () => eventService.getEventPositions(eventId, 50),
    staleTime: Infinity, // 纯缓存
  })

  // 获取雷达持仓（高分用户持仓）
  const { data: radarData } = useQuery({
    queryKey: ['event-radar-positions', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}/radar-positions`)
      return res.json()
    },
    staleTime: 5 * 60 * 1000, // 5分钟缓存
  })

  // 获取聪明钱持仓（从 smart_money_positions 表）
  const { data: smartMoneyData, refetch: refetchSmartMoney } = useQuery({
    queryKey: ['event-smart-money', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/smart-money/${eventId}`)
      return res.json()
    },
    staleTime: 1 * 60 * 1000, // 1分钟缓存
    refetchInterval: 5 * 60 * 1000, // 5分钟自动刷新
  })

  const getScoreColor = (score?: number | null) => {
    if (score === null || score === undefined) return 'text-gray-400'
    if (score >= 70) return 'text-red-600' // ELITE
    if (score >= 55) return 'text-blue-600' // SHARP
    if (score >= 40) return 'text-green-600' // SKILLED
    if (score >= 25) return 'text-yellow-600' // AVERAGE
    if (score >= 10) return 'text-orange-500' // WEAK
    return 'text-gray-400' // INVALID
  }
  const getScoreBadge = (score?: number | null) => {
    if (score === null || score === undefined) return 'bg-gray-100 text-gray-400'
    if (score >= 70) return 'bg-red-100 text-red-700' // ELITE
    if (score >= 55) return 'bg-blue-100 text-blue-700' // SHARP
    if (score >= 40) return 'bg-green-100 text-green-700' // SKILLED
    if (score >= 25) return 'bg-yellow-100 text-yellow-700' // AVERAGE
    if (score >= 10) return 'bg-orange-100 text-orange-700' // WEAK
    return 'bg-gray-100 text-gray-400' // INVALID
  }

  // 获取置信度颜色和标签
  const getConfidenceStyle = (ratio: number | null | undefined) => {
    if (ratio === null || ratio === undefined) {
      return { color: 'text-gray-400 font-bold', label: '--' }
    }
    if (ratio >= 5) {
      return { color: 'text-purple-600 font-bold', label: '重仓出击' }
    }
    if (ratio >= 2) {
      return { color: 'text-red-600 font-bold', label: '积极投入' }
    }
    if (ratio >= 1) {
      return { color: 'text-blue-600 font-bold', label: '正常仓位' }
    }
    if (ratio >= 0.5) {
      return { color: 'text-orange-500 font-bold', label: '轻仓试探' }
    }
    return { color: 'text-gray-400 font-bold', label: '小试牛刀' }
  }

  /**
   * 简化展示 size_history
   * 100000;105360;105399;199999 → 100k ↑ 199k
   * 变化小于 10% 的步骤会被省略
   */
  const formatSizeHistory = (sizeHistory: string | undefined): string | null => {
    if (!sizeHistory || !sizeHistory.includes(';')) return null
    
    const sizes = sizeHistory
      .split(';')
      .map((s) => parseInt(s))
      .filter((s) => !isNaN(s))
    
    if (sizes.length < 2) return null
    
    const result: string[] = []
    let lastShownIndex = 0
    
    // 始终显示第一个值
    const first = sizes[0]
    result.push(first >= 1000 ? `${(first / 1000).toFixed(0)}k` : String(first))
    
    for (let i = 1; i < sizes.length; i++) {
      const current = sizes[i]
      const prev = sizes[lastShownIndex]
      const changeRatio = Math.abs(current - prev) / prev
      
      // 变化超过 10% 或者是最后一个值，则显示
      const isLast = i === sizes.length - 1
      if (changeRatio > 0.1 || isLast) {
        const arrow = current > prev ? '↑' : current < prev ? '↓' : '→'
        const value = current >= 1000 ? `${(current / 1000).toFixed(0)}k` : String(current)
        result.push(`${arrow}${value}`)
        lastShownIndex = i
      }
    }
    
    return result.join(' ')
  }

  // 同步持仓
  const handleSyncPositions = useCallback(async () => {
    setIsSyncing(true)
    try {
      const result: any = await eventService.syncEventPositions(eventId)
      await refetch()
      const message = result?.message || '持仓数据刷新成功'
      toast.success(message)
    } catch (error) {
      console.error('同步失败:', error)
      toast.error('刷新失败，请重试')
    } finally {
      setIsSyncing(false)
    }
  }, [eventId, refetch])

  // 自动同步：如果没有持仓数据，自动请求
  useEffect(() => {
    const positions = positionsData?.positions || []

    // 条件：数据已加载 && 没有持仓 && 未自动同步过
    if (!positionsLoading && positions.length === 0 && !autoSynced && !isSyncing) {
      console.log('📡 检测到无持仓数据，自动同步...')
      setAutoSynced(true) // 标记已自动同步，避免重复
      handleSyncPositions()
    }
  }, [positionsData, positionsLoading, autoSynced, isSyncing, handleSyncPositions])

  // AI 分析：调用 LLM
  const handleAIAnalyze = async () => {
    setIsAnalyzing(true)
    try {
      const response = await fetch(`/api/events/${eventId}/analyze`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) {
        toast.error(data.error || 'AI 分析失败')
        return
      }
      toast.success('分析完成')
      refetchAnalysis() // 刷新数据
    } catch (error) {
      console.error('AI 分析失败:', error)
      toast.error('AI 分析失败')
    } finally {
      setIsAnalyzing(false)
    }
  }

  // 采集TOP持仓者
  const handleCollectTopHolders = async () => {
    setIsCollecting(true)
    try {
      const result: any = await eventService.collectTopHolders(eventId, 30)
      const { success_count = 0, fail_count = 0 } = result || {}
      toast.success(`采集完成：成功 ${success_count}，失败 ${fail_count}`)
      refetch() // 刷新列表
    } catch (error) {
      console.error('采集失败:', error)
      toast.error('采集失败，请重试')
    } finally {
      setIsCollecting(false)
    }
  }

  // 聪明钱采集（批量采集该市场所有即将开赛的比赛）
  const handleSyncSmartMoney = async () => {
    const { identifyMarket } = await import('@/config/markets')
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

  if (eventLoading) {
    return (
      <div className="text-center py-12">
        <RefreshCw className="w-8 h-8 animate-spin mx-auto text-primary-600" />
        <p className="mt-4 text-gray-600">加载中...</p>
      </div>
    )
  }

  const event = eventData
  const allPositions = positionsData?.positions || []
  const stats = positionsData?.stats

  const positionsWithIndex = allPositions.map((pos, index) => ({
    ...pos,
    originalIndex: index + 1,
  }))

  // 过滤套利账号、双边、多边
  const positions = positionsWithIndex.filter((pos) => {
    // 过滤套利账号（EXTREME 和 HIGH）
    if (hideArbitrage && (pos.arbitrage_level === 'EXTREME' || pos.arbitrage_level === 'HIGH')) {
      return false
    }

    // 过滤双边（arbitrage_intensity === 30）
    if (hideBilateral && (pos as any).arbitrage_intensity === 30) {
      return false
    }

    // 过滤多边套利（arbitrage_intensity === 20）
    if (hideMultilateralArbitrage && (pos as any).arbitrage_intensity === 20) {
      return false
    }

    // 过滤多边正常（arbitrage_intensity === 10）
    if (hideMultilateralNormal && (pos as any).arbitrage_intensity === 10) {
      return false
    }

    return true
  })

  // 排序逻辑
  const sortedPositions = [...positions].sort((a, b) => {
    if (sportsPnlSort) {
      const aPnl = (a as any).sports_pnl || 0
      const bPnl = (b as any).sports_pnl || 0
      return sportsPnlSort === 'asc' ? aPnl - bPnl : bPnl - aPnl
    }
    if (overallPnlSort) {
      const aPnl = (a as any).overall_pnl || 0
      const bPnl = (b as any).overall_pnl || 0
      return overallPnlSort === 'asc' ? aPnl - bPnl : bPnl - aPnl
    }
    if (smartScoreSort) {
      const aScore = a.smart_score ?? -Infinity
      const bScore = b.smart_score ?? -Infinity
      return smartScoreSort === 'asc' ? aScore - bScore : bScore - aScore
    }
    return a.originalIndex - b.originalIndex
  })

  // 统计套利账号数量
  const arbitrageCount = allPositions.filter(
    (pos) => pos.arbitrage_level === 'EXTREME' || pos.arbitrage_level === 'HIGH'
  ).length

  // 统计双边数量（arbitrage_intensity === 30）
  const bilateralCount = allPositions.filter((pos) => (pos as any).arbitrage_intensity === 30).length

  // 统计多边套利数量（arbitrage_intensity === 20）
  const multilateralArbitrageCount = allPositions.filter((pos) => (pos as any).arbitrage_intensity === 20).length

  // 统计多边正常数量（arbitrage_intensity === 10）
  const multilateralNormalCount = allPositions.filter((pos) => (pos as any).arbitrage_intensity === 10).length

  return (
    <div className="space-y-4">
      {/* 头部 */}
      <div className="bg-white rounded-lg shadow-sm p-4">
        <div className="flex items-center gap-3">
          {/* 左侧：图标 */}
          {event?.icon && (
            <a
              href={
                event?.slug
                  ? `https://polymarket.com/event/${event.slug}`
                  : `https://polymarketanalytics.com/markets/${eventId}#positions`
              }
              target="_blank"
              rel="noopener noreferrer"
              className="flex-shrink-0 w-16 h-16 rounded-lg overflow-hidden hover:opacity-80 transition-opacity border border-gray-200"
              title={event?.slug ? '在 Polymarket 查看' : '在 Polymarket Analytics 查看'}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={event.icon}
                alt="Market Icon"
                className="w-full h-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            </a>
          )}

          {/* 中间：标题和元数据 */}
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold text-gray-900 mb-1.5">{event?.title || '加载中...'}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
              {event?.tags && event.tags.split(';')[0] && (
                <span className="px-2 py-0.5 text-xs font-medium bg-blue-100 text-blue-700 rounded">
                  {event.tags.split(';')[0].trim()}
                </span>
              )}
              {event?.enddate && (
                <span className="flex items-center gap-1">
                  <span className="text-gray-500">开始时间:</span>
                  <span className="font-medium">{formatEndDate(event.enddate_display || event.enddate)}</span>
                </span>
              )}
              {event?.volume && (
                <span className="flex items-center gap-1">
                  <span className="text-gray-500">交易量:</span>
                  <span className="font-medium" dangerouslySetInnerHTML={{ __html: formatVolume(event.volume) }} />
                </span>
              )}
              {stats && stats.total_positions > 0 && (
                <span className="flex items-center gap-1">
                  <span className="text-gray-500">总持仓:</span>
                  <span className="font-medium">{stats.total_positions}</span>
                </span>
              )}
              <button
                onClick={handleSyncPositions}
                disabled={isSyncing}
                className="inline-flex items-center justify-center gap-1 px-2 py-0.5 bg-primary-600 text-white rounded hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-xs font-medium"
              >
                刷新
              </button>
              <button
                onClick={handleCollectTopHolders}
                disabled={isCollecting}
                className="inline-flex items-center justify-center gap-1 px-2 py-0.5 bg-primary-600 text-white rounded hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-xs font-medium"
              >
                采集
              </button>
            </div>
          </div>

          {/* 右侧：价格条 */}
          <div className="flex flex-col items-end gap-1">
            {priceData?.market &&
              (() => {
                const question = priceData.market.question
                const outcomes = priceData.market.outcomes
                const prices = priceData.market.prices
                const c1 = Math.round(parseFloat(prices[0] || '0') * 100)
                const c2 = Math.round(parseFloat(prices[1] || '0') * 100)
                const shortName = (name: string) => {
                  if (name.length <= 8) return name
                  return name.split(' ')[0].slice(0, 8)
                }
                return (
                  <>
                    {question && (
                      <div className="text-xs text-gray-600 text-right" title={question}>
                        {question}
                      </div>
                    )}
                    <div className="flex items-center gap-2 px-3 py-2 rounded-md">
                      {priceData.live && <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse" />}
                      <span className="text-sm text-green-700 truncate max-w-20" title={outcomes[0]}>
                        {shortName(outcomes[0])}
                      </span>
                      <span className="text-lg font-bold text-green-600">{c1}¢</span>
                      <div className="w-32 h-3 bg-gray-200 rounded-full overflow-hidden flex">
                        <div className="h-full bg-green-500" style={{ width: `${c1}%` }} />
                        <div className="h-full bg-red-400" style={{ width: `${c2}%` }} />
                      </div>
                      <span className="text-lg font-bold text-red-500">{c2}¢</span>
                      <span className="text-sm text-red-600 truncate max-w-20" title={outcomes[1]}>
                        {shortName(outcomes[1])}
                      </span>
                    </div>
                  </>
                )
              })()}
          </div>
        </div>
      </div>

      {/* AI 分析结果 */}
      <div className="bg-white rounded-lg shadow-sm p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold text-gray-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-purple-600" />
            AI 分析
            {analysisData?.exists && analysisData.created_at && (
              <span className="text-xs text-gray-400 font-normal">
                (
                {new Date(analysisData.created_at + 'Z').toLocaleString('zh-CN', {
                  timeZone: 'Asia/Shanghai',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                )
              </span>
            )}
          </h3>
          <button
            onClick={handleAIAnalyze}
            disabled={isAnalyzing}
            className="text-xs text-purple-600 hover:text-purple-700 disabled:opacity-50"
          >
            {isAnalyzing ? '分析中...' : analysisData?.exists ? '🔄 重新分析' : '🚀 开始分析'}
          </button>
        </div>
        {analysisData?.exists ? (
          <div className="space-y-3">
            {/* 多模型结果展示 */}
            {(analysisData.results || [{ ...analysisData.result, model_name: 'unknown' }]).map(
              (r: any, idx: number) => {
                return (
                  <div key={idx} className="border border-gray-200 rounded-lg p-3">
                    <div className="flex items-center justify-between gap-4">
                      {/* 左侧：模型名称和时间 */}
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-gray-900">{r.model_name}</span>
                        {r.duration_ms && (
                          <span className="text-xs text-gray-400">{(r.duration_ms / 1000).toFixed(1)}s</span>
                        )}
                      </div>
                      {/* 右侧：推荐详情 */}
                      <div className="flex items-center gap-3 flex-wrap">
                        {r.recommend && (
                          <>
                            <span className="text-sm">
                              <span className="text-gray-500">方向:</span>{' '}
                              <span className="font-semibold text-gray-900">{r.direction}</span>
                            </span>
                            <span className="text-sm">
                              <span className="text-gray-500">市场:</span>{' '}
                              <span className="font-medium">{r.market_type}</span>
                            </span>
                            <span className="text-sm">
                              <span className="text-gray-500">置信度:</span>{' '}
                              <span
                                className={`font-semibold ${
                                  r.confidence >= 70
                                    ? 'text-green-600'
                                    : r.confidence >= 50
                                    ? 'text-yellow-600'
                                    : 'text-gray-600'
                                }`}
                              >
                                {r.confidence}%
                              </span>
                            </span>
                          </>
                        )}
                        {/* 最右端：推荐结果 */}
                        <span
                          className={`px-3 py-1 rounded-full text-sm font-semibold ${
                            r.recommend ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {r.recommend ? '✅ BET' : '⏸️ SKIP'}
                        </span>
                      </div>
                    </div>
                    {/* 分析摘要 */}
                    <div className="bg-gray-50 rounded-lg p-2 mt-2">
                      <p className="text-sm text-gray-700">{r.analysis_summary}</p>
                      {r.risk_warning && <p className="text-sm text-orange-600 mt-1">⚠️ {r.risk_warning}</p>}
                    </div>
                  </div>
                )
              }
            )}
          </div>
        ) : (
          <div className="text-sm text-gray-500 text-center py-4">暂无分析结果，点击「开始分析」调用 AI</div>
        )}
      </div>

      {/* 雷达持仓（高分用户） */}
      <div className="bg-white rounded-lg shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-red-600" />
            <h3 className="text-base font-semibold text-gray-900">雷达持仓</h3>
          </div>
          <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={radarEliteOnly}
              onChange={(e) => setRadarEliteOnly(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300"
            />
            仅ELITE
            {radarData?.positions?.length > 0 && (
              <span className="ml-1 text-sm font-bold text-red-600">
                {radarEliteOnly
                  ? radarData.positions.filter((p: any) => p.smart_score >= 70).length
                  : radarData.positions.length}
                <span className="text-gray-400 font-normal mx-0.5">/</span>
                {radarData.positions.length}
              </span>
            )}
          </label>
        </div>
        {radarData?.positions?.length > 0 ? (
          <div className="grid grid-cols-2 gap-2 p-3">
            {radarData.positions
              .filter((p: any) => !radarEliteOnly || p.smart_score >= 70)
              .map((pos: any, idx: number) => {
                const type = getDirectionType(pos.question, eventData?.title || '')
                return (
                  <div
                    key={`${pos.trader_id}-${idx}`}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg ${
                      pos.smart_score >= 70 ? 'bg-red-50 hover:bg-red-100' : 'bg-gray-50 hover:bg-gray-100'
                    }`}
                  >
                    <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${getScoreBadge(pos.smart_score)}`}>
                      {pos.smart_score?.toFixed(0)}
                    </span>
                    <span
                      className="text-sm text-gray-900 cursor-pointer hover:text-primary-600 truncate flex-1"
                      onClick={() => router.push(`/profiles/${pos.trader_id}`)}
                      title={pos.trader_name || pos.trader_id}
                    >
                      {pos.trader_name || pos.trader_id.slice(0, 8)}
                    </span>
                    <span
                      className={`px-2 py-1 rounded text-sm font-medium ${
                        type === 'success'
                          ? 'bg-green-100 text-green-700'
                          : type === 'warning'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-gray-200 text-gray-600'
                      }`}
                    >
                      {pos.question || 'N/A'}
                    </span>
                    <span className={`text-xs ${getConfidenceStyle(pos.confidence_ratio).color}`}>
                      {getConfidenceStyle(pos.confidence_ratio).label}{pos.confidence_ratio ? `${pos.confidence_ratio.toFixed(1)}x` : ''}
                    </span>
                    <div
                      className={
                        pos.smart_score >= 70
                          ? 'bg-gradient-to-r from-primary-500 to-neo-blue px-2 py-1 rounded-lg shadow-neo-sm'
                          : ''
                      }
                    >
                      <span className={`text-sm font-bold ${pos.smart_score >= 70 ? 'text-white' : 'text-gray-900'}`}>
                        ${formatAmountCompact(pos.current_value)}
                      </span>
                    </div>
                  </div>
                )
              })}
          </div>
        ) : (
          <div className="text-sm text-gray-500 text-center py-4">暂无高分用户持仓</div>
        )}
      </div>

      {/* 聪明钱持仓（实时采集） */}
      <div className="bg-white rounded-lg shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-yellow-500">⚡</span>
            <h3 className="text-base font-semibold text-gray-900">聪明钱持仓</h3>
            <button
              onClick={handleSyncSmartMoney}
              disabled={isSyncingSmartMoney}
              className="px-2 py-0.5 text-xs bg-yellow-500 text-white rounded hover:bg-yellow-600 disabled:opacity-50 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${isSyncingSmartMoney ? 'animate-spin' : ''}`} />
              {isSyncingSmartMoney ? '采集中...' : '采集'}
            </button>
            <button
              onClick={() => {
                // 获取所有有多仓位的 trader_id
                if (!smartMoneyData?.positions) return
                const filteredPositions = smartMoneyData.positions.filter((pos: any) =>
                  hideSmallSmartMoney ? pos.current_value >= 10 : true
                )
                const groupedByTrader = new Map<string, any[]>()
                filteredPositions.forEach((pos: any) => {
                  if (!groupedByTrader.has(pos.trader_id)) {
                    groupedByTrader.set(pos.trader_id, [])
                  }
                  groupedByTrader.get(pos.trader_id)!.push(pos)
                })
                const multiTraderIds = Array.from(groupedByTrader.entries())
                  .filter(([, positions]) => positions.length > 1)
                  .map(([traderId]) => traderId)

                // 判断是全部展开还是全部收起
                const allExpanded = multiTraderIds.every((id) => expandedSmartMoneyTraders.has(id))
                if (allExpanded) {
                  setExpandedSmartMoneyTraders(new Set())
                } else {
                  setExpandedSmartMoneyTraders(new Set(multiTraderIds))
                }
              }}
              className="px-2 py-0.5 text-xs bg-amber-100 text-amber-700 rounded hover:bg-amber-200 flex items-center gap-1"
            >
              {expandedSmartMoneyTraders.size > 0 ? '收起全部' : '展开全部'}
            </button>
          </div>
          <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={hideSmallSmartMoney}
              onChange={(e) => setHideSmallSmartMoney(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300"
            />
            隐藏小额(&lt;$10)
            {smartMoneyData?.positions?.length > 0 && hideSmallSmartMoney && (
              <span className="text-yellow-600 font-medium">
                ({smartMoneyData.positions.filter((p: any) => p.current_value < 10).length})
              </span>
            )}
          </label>
        </div>
        {smartMoneyData?.positions?.length > 0 ? (
          <div className="flex flex-col gap-2 p-3">
            {(() => {
              // 1. 过滤小额
              const filteredPositions = smartMoneyData.positions.filter((pos: any) =>
                hideSmallSmartMoney ? pos.current_value >= 10 : true
              )

              // 2. 按 trader_id 分组
              const groupedByTrader = new Map<string, any[]>()
              filteredPositions.forEach((pos: any) => {
                const traderId = pos.trader_id
                if (!groupedByTrader.has(traderId)) {
                  groupedByTrader.set(traderId, [])
                }
                groupedByTrader.get(traderId)!.push(pos)
              })

              // 3. 每组按金额排序，取最大的作为主仓位
              const traderGroups = Array.from(groupedByTrader.entries()).map(([traderId, positions]) => {
                const sorted = positions.sort((a: any, b: any) => b.current_value - a.current_value)
                return {
                  traderId,
                  mainPosition: sorted[0],
                  otherPositions: sorted.slice(1),
                  totalValue: positions.reduce((sum: number, p: any) => sum + p.current_value, 0),
                }
              })

              // 4. 按主仓位金额排序（保持原有排序逻辑）
              traderGroups.sort((a, b) => b.mainPosition.current_value - a.mainPosition.current_value)

              // 渲染单个仓位行
              const renderPositionRow = (
                pos: any,
                idx: number,
                isSubPosition: boolean = false,
                hasMultiple: boolean = false,
                onToggle?: () => void
              ) => {
                const rowKey = `sm-${pos.trader_id}-${pos.asset}-${idx}`
                const sizeHistory = pos.size_history ? pos.size_history.split(';').map(Number) : []
                const sizeChanged = sizeHistory.length > 1
                const lastSize = sizeHistory[sizeHistory.length - 1] || pos.current_size
                const firstSize = sizeHistory.length > 0 ? sizeHistory[0] : lastSize
                const sizeChange = lastSize - firstSize
                const changePercent = firstSize > 0 ? ((sizeChange / firstSize) * 100).toFixed(0) : 0
                const chartData = sizeHistory.map((val: number, i: number) => ({ idx: i, value: val }))
                const trendUp = sizeHistory.length > 1 && lastSize >= sizeHistory[0]
                const questionForDirection = pos.outcome || ''
                const directionType = getDirectionType(questionForDirection, event?.title || '')
                const outcomeColorClass =
                  directionType === 'success'
                    ? 'text-green-600 font-semibold'
                    : directionType === 'warning'
                    ? 'text-red-600 font-semibold'
                    : directionType === 'danger'
                    ? 'text-red-400'
                    : directionType === 'neutral'
                    ? 'text-gray-600'
                    : directionType === 'purple'
                    ? 'text-purple-600 font-semibold'
                    : directionType === 'purple-light'
                    ? 'text-purple-400'
                    : 'text-gray-600'

                return (
                  <div
                    key={rowKey}
                    className={`flex items-center gap-2 px-3 py-2 ${
                      isSubPosition ? 'bg-amber-50/50 ml-6 border-l-2 border-amber-200' : ''
                    }`}
                  >
                    <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${getScoreBadge(pos.smart_score)}`}>
                      {pos.smart_score?.toFixed(0)}
                    </span>
                    {!isSubPosition ? (
                      <span
                        className="text-sm text-gray-900 cursor-pointer hover:text-primary-600 truncate"
                        onClick={() => router.push(`/profiles/${pos.trader_id}`)}
                        title={pos.trader_id}
                        style={{ minWidth: '80px', maxWidth: '80px' }}
                      >
                        {pos.trader_id.slice(0, 8)}...
                      </span>
                    ) : (
                      <span style={{ minWidth: '80px', maxWidth: '80px' }} />
                    )}
                    {/* title + position + 展开 整合为一个可点击区域 */}
                    <div
                      className={`flex items-center gap-1.5 text-sm ${
                        !isSubPosition && hasMultiple ? 'cursor-pointer hover:bg-amber-50 px-1 -mx-1 rounded' : ''
                      }`}
                      onClick={!isSubPosition && hasMultiple && onToggle ? onToggle : undefined}
                      title={
                        pos.title
                          ? `${pos.title} (${pos.outcome})${hasMultiple ? ' - 点击展开/收起' : ''}`
                          : pos.outcome
                      }
                    >
                      {pos.title && <span className="text-gray-700">{pos.title} </span>}
                      <span className={outcomeColorClass}>({pos.outcome || 'N/A'})</span>
                      {/* 多仓位徽章 */}
                      {!isSubPosition && hasMultiple && (
                        <span className="bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full text-[10px] font-bold flex-shrink-0">
                          +{pos._otherCount} 展开
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 ml-auto flex-shrink-0">
                      {!isSubPosition && pos.remark && (
                        <span className="text-sm font-bold text-red-600" title={pos.remark}>
                          {pos.remark}
                        </span>
                      )}
                      {/* 简化历史链展示 + 悬浮柱状图 */}
                      <div className="flex items-center gap-1.5">
                        {/* 悬浮柱状图容器 */}
                        {pos.size_history && pos.size_history.includes(';') && (
                          <div className="relative group/size cursor-default">
                            {/* 简化历史链文字 */}
                            {(() => {
                              const historyText = formatSizeHistory(pos.size_history)
                              return historyText ? (
                                <span className="text-[10px] text-gray-400 font-normal">
                                  {historyText}
                                </span>
                              ) : null
                            })()}
                            {/* 悬浮柱状图 */}
                            <div className="absolute bottom-full right-0 mb-1 hidden group-hover/size:block z-20">
                              <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 shadow-lg whitespace-nowrap">
                                <div className="flex items-end gap-1 h-12">
                                  {(() => {
                                    const sizes = pos.size_history
                                      ?.split(';')
                                      .map((s: string) => parseInt(s))
                                      .filter((s: number) => !isNaN(s)) || []
                                    const maxSize = Math.max(...sizes)
                                    return sizes.map((s: number, i: number) => {
                                      const height = maxSize > 0 ? Math.max((s / maxSize) * 100, 8) : 8
                                      const isLast = i === sizes.length - 1
                                      const isIncrease = i > 0 && s > sizes[i - 1]
                                      const isDecrease = i > 0 && s < sizes[i - 1]
                                      return (
                                        <div
                                          key={i}
                                          className={`w-3 rounded-t transition-all ${
                                            isLast
                                              ? 'bg-blue-500'
                                              : isIncrease
                                              ? 'bg-green-500'
                                              : isDecrease
                                              ? 'bg-red-500'
                                              : 'bg-gray-400'
                                          }`}
                                          style={{ height: `${height}%` }}
                                          title={s >= 1000 ? `${(s / 1000).toFixed(1)}K` : String(s)}
                                        />
                                      )
                                    })
                                  })()}
                                </div>
                                <div className="flex justify-between text-xs text-gray-500 mt-1.5 gap-2">
                                  <span>
                                    {(() => {
                                      const sizes = pos.size_history
                                        ?.split(';')
                                        .map((s: string) => parseInt(s))
                                        .filter((s: number) => !isNaN(s)) || []
                                      const first = sizes[0]
                                      return first >= 1000 ? `${(first / 1000).toFixed(1)}K` : first
                                    })()}
                                  </span>
                                  <span>→</span>
                                  <span className="font-medium text-gray-700">
                                    {pos.current_size >= 1000 ? `${(pos.current_size / 1000).toFixed(1)}K` : Math.round(pos.current_size)}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="text-right" style={{ minWidth: '55px' }}>
                        <span className="text-sm font-bold text-gray-900">{formatAmountCompact(pos.current_size)}</span>
                        {sizeChanged && sizeChange !== 0 && (
                          <span className={`text-xs ml-0.5 ${sizeChange > 0 ? 'text-green-600' : 'text-red-600'}`}>
                            {sizeChange > 0 ? '↑' : '↓'}
                            {changePercent}%
                          </span>
                        )}
                      </div>
                      <div className="text-right" style={{ minWidth: '50px' }}>
                        <span className="text-sm font-bold text-green-600">
                          ${formatAmountCompact(pos.current_value)}
                        </span>
                      </div>
                      {/* 置信度 */}
                      <div className="text-right" style={{ minWidth: '90px' }}>
                        <span className={`text-xs ${getConfidenceStyle(pos.confidence_ratio).color}`}>
                          {getConfidenceStyle(pos.confidence_ratio).label}{pos.confidence_ratio ? `${pos.confidence_ratio.toFixed(1)}x` : '--'}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              }

              return traderGroups.map((group, groupIdx) => {
                const isExpanded = expandedSmartMoneyTraders.has(group.traderId)
                const hasMultiple = group.otherPositions.length > 0
                const toggleExpand = () => {
                  setExpandedSmartMoneyTraders((prev) => {
                    const next = new Set(prev)
                    if (next.has(group.traderId)) {
                      next.delete(group.traderId)
                    } else {
                      next.add(group.traderId)
                    }
                    return next
                  })
                }
                // 给主仓位添加其他仓位数量信息
                const mainPosWithCount = { ...group.mainPosition, _otherCount: group.otherPositions.length }

                return (
                  <div key={`group-${group.traderId}`}>
                    {/* 主仓位行 */}
                    {renderPositionRow(mainPosWithCount, groupIdx, false, hasMultiple, toggleExpand)}
                    {/* 其他仓位（展开时显示） */}
                    {isExpanded &&
                      group.otherPositions.map((pos: any, subIdx: number) =>
                        renderPositionRow(pos, groupIdx * 100 + subIdx + 1, true)
                      )}
                  </div>
                )
              })
            })()}
          </div>
        ) : (
          <div className="text-sm text-gray-500 text-center py-4">暂无聪明钱持仓数据</div>
        )}
      </div>

      {/* 持仓列表 */}
      <div className="bg-white rounded-lg shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold text-gray-900">
              TOP 持仓者{' '}
              <span className="text-xs font-normal text-gray-500">
                ({positions.length}/{allPositions.length})
              </span>
            </h2>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hideArbitrage}
                onChange={(e) => setHideArbitrage(e.target.checked)}
                className="w-4 h-4 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
              />
              <span className="text-sm text-gray-700">
                隐藏套利账号
                {arbitrageCount > 0 && <span className="ml-1 text-red-600 font-semibold">({arbitrageCount})</span>}
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hideBilateral}
                onChange={(e) => setHideBilateral(e.target.checked)}
                className="w-4 h-4 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
              />
              <span className="text-sm text-gray-700">
                隐藏双边(30)
                {bilateralCount > 0 && <span className="ml-1 text-red-600 font-semibold">({bilateralCount})</span>}
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hideMultilateralArbitrage}
                onChange={(e) => setHideMultilateralArbitrage(e.target.checked)}
                className="w-4 h-4 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
              />
              <span className="text-sm text-gray-700">
                隐藏多边套利(20)
                {multilateralArbitrageCount > 0 && (
                  <span className="ml-1 text-red-600 font-semibold">({multilateralArbitrageCount})</span>
                )}
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hideMultilateralNormal}
                onChange={(e) => setHideMultilateralNormal(e.target.checked)}
                className="w-4 h-4 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
              />
              <span className="text-sm text-gray-700">
                隐藏多边正常(10)
                {multilateralNormalCount > 0 && (
                  <span className="ml-1 text-red-600 font-semibold">({multilateralNormalCount})</span>
                )}
              </span>
            </label>
          </div>
        </div>

        {positionsLoading ? (
          <div className="text-center py-12">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-600" />
            <p className="mt-4 text-gray-600">加载持仓数据...</p>
          </div>
        ) : positions.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-gray-600">暂无持仓数据</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-16">
                    排名
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-36">
                    交易者
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-44">
                    持仓方向
                  </th>
                  <th
                    className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-36 cursor-pointer hover:bg-gray-100 select-none"
                    onClick={() => {
                      if (smartScoreSort === null) {
                        setSmartScoreSort('desc')
                        setSportsPnlSort(null)
                        setOverallPnlSort(null)
                      } else if (smartScoreSort === 'desc') {
                        setSmartScoreSort('asc')
                      } else {
                        setSmartScoreSort(null)
                      }
                    }}
                  >
                    Smart Score
                    {smartScoreSort && <span className="ml-1">{smartScoreSort === 'asc' ? '↑' : '↓'}</span>}
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider w-28">
                    当前价值
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-20">
                    置信度
                  </th>
                  <th
                    className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-28 cursor-pointer hover:bg-gray-100 select-none"
                    onClick={() => {
                      if (sportsPnlSort === null) {
                        setSportsPnlSort('desc')
                        setOverallPnlSort(null)
                        setSmartScoreSort(null)
                      } else if (sportsPnlSort === 'desc') {
                        setSportsPnlSort('asc')
                      } else {
                        setSportsPnlSort(null)
                      }
                    }}
                  >
                    Sports PNL
                    {sportsPnlSort && <span className="ml-1">{sportsPnlSort === 'asc' ? '↑' : '↓'}</span>}
                  </th>
                  <th
                    className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-28 cursor-pointer hover:bg-gray-100 select-none"
                    onClick={() => {
                      if (overallPnlSort === null) {
                        setOverallPnlSort('desc')
                        setSportsPnlSort(null)
                        setSmartScoreSort(null)
                      } else if (overallPnlSort === 'desc') {
                        setOverallPnlSort('asc')
                      } else {
                        setOverallPnlSort(null)
                      }
                    }}
                  >
                    Overall PNL
                    {overallPnlSort && <span className="ml-1">{overallPnlSort === 'asc' ? '↑' : '↓'}</span>}
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-32">
                    钱包创建时间
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-24">
                    已结算仓位
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-28">
                    套利强度
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-72">
                    套利说明
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {sortedPositions.map((position) => {
                  return (
                    <tr key={`${position.trader_id}-${position.originalIndex}`} className="hover:bg-gray-50">
                      <td className="px-4 py-2 text-center">
                        <span className="text-sm font-semibold text-gray-900">{position.originalIndex}</span>
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <div
                              className="text-sm font-medium text-gray-900 truncate max-w-[100px] cursor-pointer hover:text-primary-600"
                              title={position.trader_name || position.trader_id}
                              onClick={() => router.push(`/profiles/${position.trader_id}`)}
                            >
                              {position.trader_name ||
                                `${position.trader_id.slice(0, 6)}...${position.trader_id.slice(-4)}`}
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <a
                                href={`https://polymarket.com/profile/${position.trader_id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block w-3.5 h-3.5 rounded overflow-hidden hover:opacity-80 transition-opacity"
                                title="在 Polymarket 查看"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src="/icons/polymarket.jpeg"
                                  alt="Polymarket"
                                  className="w-full h-full object-cover"
                                />
                              </a>
                              <a
                                href={`https://polymarketanalytics.com/traders/${position.trader_id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block w-3.5 h-3.5 rounded overflow-hidden hover:opacity-80 transition-opacity"
                                title="在 Polymarket Analytics 查看"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src="/icons/polymarket-anaytics.png"
                                  alt="Analytics"
                                  className="w-full h-full object-cover"
                                />
                              </a>
                            </div>
                            {position.arbitrage_level &&
                              (position.arbitrage_level === 'EXTREME' || position.arbitrage_level === 'HIGH') && (
                                <span
                                  className={`px-1.5 py-0.5 text-xs font-semibold rounded flex-shrink-0 ${
                                    position.arbitrage_level === 'EXTREME'
                                      ? 'bg-red-600 text-white'
                                      : 'bg-orange-100 text-orange-800'
                                  }`}
                                  title={`套利评分: ${position.arbitrage_score?.toFixed(0) || 0}`}
                                >
                                  {position.arbitrage_level === 'EXTREME' ? '⚠️ 套利' : '套利'}
                                </span>
                              )}
                          </div>
                          {position.trader_tags && (
                            <div className="flex flex-wrap gap-0.5">
                              {position.trader_tags.split(';').map((tag, idx) => (
                                <span
                                  key={idx}
                                  className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-700"
                                >
                                  {tag.trim()}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-col gap-0.5">
                          {(() => {
                            const direction = getDirectionDisplay(position.question, event?.title || '')
                            const type = getDirectionType(position.question, event?.title || '')
                            return (
                              <span
                                className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-xs font-semibold border ${
                                  type === 'success'
                                    ? 'bg-green-600 text-white'
                                    : type === 'warning'
                                    ? 'bg-red-600 text-white'
                                    : type === 'danger'
                                    ? 'bg-red-100 text-red-700 border-red-300'
                                    : type === 'neutral'
                                    ? 'bg-gray-100 text-gray-700 border-gray-300'
                                    : type === 'purple'
                                    ? 'bg-purple-600 text-white'
                                    : type === 'purple-light'
                                    ? 'bg-purple-100 text-purple-700 border-purple-300'
                                    : 'bg-green-100 text-green-700 border-green-300'
                                }`}
                              >
                                {direction}
                              </span>
                            )
                          })()}
                          <span
                            className="text-xs text-gray-500 truncate max-w-[160px] cursor-help"
                            title={position.question}
                          >
                            {position.question}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2 text-center">
                        {position.smart_score !== null && position.smart_score !== undefined ? (
                          <span className={`text-base font-bold ${getScoreColor(position.smart_score)}`}>
                            {position.smart_score.toFixed(1)}
                          </span>
                        ) : (
                          <span className="text-sm text-gray-400">-</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {(() => {
                          const value = position.current_value
                          const formatted = formatAmountCompact(value)
                          const match = formatted.match(/^(-?)(\d+)(\.?\d*)([KMB]?)$/)
                          const titleText = `$${formatNumber(value)}`

                          if (match) {
                            const [, sign, integer, decimal, unit] = match
                            return (
                              <span className="inline-flex items-baseline justify-end cursor-help" title={titleText}>
                                <span className="text-sm font-semibold text-gray-900">
                                  {sign}${integer}
                                </span>
                                {(decimal || unit) && (
                                  <span className="text-xs font-semibold text-gray-900">
                                    {decimal}
                                    {unit}
                                  </span>
                                )}
                              </span>
                            )
                          }
                          return (
                            <span className="text-sm font-semibold text-gray-900 cursor-help" title={titleText}>
                              ${formatted}
                            </span>
                          )
                        })()}
                      </td>
                      <td className="px-4 py-2 text-center text-sm">
                        {(position as any).confidence_ratio !== undefined &&
                        (position as any).confidence_ratio !== null ? (
                          <span
                            className={`font-medium ${
                              (position as any).confidence_ratio >= 2
                                ? 'text-red-600'
                                : (position as any).confidence_ratio >= 0.7
                                ? 'text-gray-600'
                                : 'text-gray-400'
                            }`}
                          >
                            {(position as any).confidence_ratio.toFixed(1)}x
                          </span>
                        ) : (
                          <span className="text-gray-400">--</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-center text-sm">
                        <span
                          className={`cursor-help font-medium ${
                            (position as any).sports_pnl >= 0 ? 'text-green-600' : 'text-red-600'
                          }`}
                          title={`完整金额: $${formatNumber(Math.abs((position as any).sports_pnl || 0))}`}
                        >
                          {(() => {
                            const value = (position as any).sports_pnl || 0
                            const formatted = formatAmountCompact(value)
                            const match = formatted.match(/^([+\-$]?)(.*?)([KMB])$/)
                            if (match) {
                              return (
                                <>
                                  {match[1]}
                                  {match[2]}
                                  <span className="font-semibold text-xs">{match[3]}</span>
                                </>
                              )
                            }
                            return formatted
                          })()}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-center text-sm">
                        <span
                          className={`cursor-help font-medium ${
                            (position as any).overall_pnl >= 0 ? 'text-green-600' : 'text-red-600'
                          }`}
                          title={`完整金额: $${formatNumber(Math.abs((position as any).overall_pnl || 0))}`}
                        >
                          {(() => {
                            const value = (position as any).overall_pnl || 0
                            const formatted = formatAmountCompact(value)
                            const match = formatted.match(/^([+\-$]?)(.*?)([KMB])$/)
                            if (match) {
                              return (
                                <>
                                  {match[1]}
                                  {match[2]}
                                  <span className="font-semibold text-xs">{match[3]}</span>
                                </>
                              )
                            }
                            return formatted
                          })()}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-center text-sm text-gray-600">
                        {(() => {
                          const createdAt = (position as any).wallet_created_at
                          if (!createdAt) return <span className="text-gray-400">--</span>
                          const date = new Date(createdAt)
                          const now = new Date()
                          const daysDiff = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))
                          return <span title={createdAt}>{daysDiff}天前</span>
                        })()}
                      </td>
                      <td className="px-4 py-2 text-center text-sm">
                        <span className="font-medium text-gray-900">
                          {(position as any).closed_positions_count || 0}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-center text-sm">
                        {(position as any).arbitrage_intensity !== undefined &&
                        (position as any).arbitrage_intensity !== null ? (
                          <span
                            className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-xs font-semibold ${
                              (position as any).arbitrage_intensity === 30
                                ? 'bg-red-100 text-red-800'
                                : (position as any).arbitrage_intensity === 20
                                ? 'bg-orange-100 text-orange-800'
                                : (position as any).arbitrage_intensity === 10
                                ? 'bg-yellow-100 text-yellow-800'
                                : 'bg-gray-100 text-gray-600'
                            }`}
                          >
                            {(position as any).arbitrage_intensity}
                          </span>
                        ) : (
                          <span className="text-gray-400">--</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-center">
                        {(() => {
                          const desc = (position as any).arbitrage_description
                          const hasDetailData = desc && desc.includes('【') && desc.includes('┌')

                          return (
                            <div className="flex items-center justify-center gap-2">
                              {hasDetailData && (
                                <button
                                  className="inline-flex items-center gap-1.5 text-xs text-primary-600 hover:text-primary-700 font-medium bg-primary-50 hover:bg-primary-100 px-2 py-1 rounded transition-colors"
                                  onClick={() => {
                                    const modal = document.createElement('div')
                                    modal.className =
                                      'fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4'
                                    modal.onclick = (e) => {
                                      if (e.target === modal) modal.remove()
                                    }
                                    modal.innerHTML = `
                                      <div class="bg-white rounded-lg shadow-xl max-w-5xl max-h-[85vh] overflow-auto p-6">
                                        <div class="flex items-center justify-between mb-4">
                                          <h3 class="text-lg font-semibold text-gray-900">交易详情分析</h3>
                                          <button class="text-gray-400 hover:text-gray-600 text-2xl leading-none">&times;</button>
                                        </div>
                                        <pre class="text-xs text-gray-700 font-mono whitespace-pre leading-relaxed overflow-x-auto">${desc
                                          .replace(/</g, '&lt;')
                                          .replace(/>/g, '&gt;')}</pre>
                                      </div>
                                    `
                                    modal.querySelector('button')!.onclick = () => modal.remove()
                                    document.body.appendChild(modal)
                                  }}
                                >
                                  查看详情
                                </button>
                              )}
                              <button
                                className="inline-flex items-center gap-1.5 text-xs text-green-600 hover:text-green-700 font-medium bg-green-50 hover:bg-green-100 px-2 py-1 rounded transition-colors"
                                onClick={async () => {
                                  const traderId = (position as any).traderId || (position as any).trader_id

                                  const modal = document.createElement('div')
                                  modal.className =
                                    'fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4'
                                  modal.onclick = (e) => {
                                    if (e.target === modal) modal.remove()
                                  }
                                  modal.innerHTML = `
                                    <div class="bg-white rounded-lg shadow-xl max-w-5xl max-h-[85vh] overflow-auto p-6 flex flex-col items-center justify-center min-w-[600px] min-h-[300px]">
                                      <div class="animate-spin rounded-full h-12 w-12 border-b-2 border-green-600 mb-4"></div>
                                      <p class="text-sm text-gray-600">正在查询最新持仓数据...</p>
                                    </div>
                                  `
                                  document.body.appendChild(modal)

                                  try {
                                    const res = await fetch(
                                      `/api/events/${eventId}/sync-positions?traderId=${traderId}`
                                    )
                                    const data = await res.json()

                                    if (data.success) {
                                      modal.innerHTML = `
                                        <div class="bg-white rounded-lg shadow-xl max-w-5xl max-h-[85vh] overflow-auto p-6">
                                          <div class="flex items-center justify-between mb-4">
                                            <h3 class="text-lg font-semibold text-gray-900">最新持仓分析</h3>
                                            <button class="text-gray-400 hover:text-gray-600 text-2xl leading-none">&times;</button>
                                          </div>
                                          <pre class="text-xs text-gray-700 font-mono whitespace-pre leading-relaxed overflow-x-auto">${data.arbitrage_description
                                            .replace(/</g, '&lt;')
                                            .replace(/>/g, '&gt;')}</pre>
                                        </div>
                                      `
                                      modal.querySelector('button')!.onclick = () => modal.remove()
                                    } else {
                                      modal.innerHTML = `
                                        <div class="bg-white rounded-lg shadow-xl max-w-5xl max-h-[85vh] overflow-auto p-6 flex flex-col items-center justify-center min-w-[600px] min-h-[300px]">
                                          <div class="text-red-500 mb-4">
                                            <svg class="w-12 h-12 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
                                            </svg>
                                          </div>
                                          <p class="text-sm text-red-600 text-center">${data.error || '查询失败'}</p>
                                          <button class="mt-4 px-4 py-2 bg-gray-200 text-gray-700 rounded hover:bg-gray-300 text-sm">关闭</button>
                                        </div>
                                      `
                                      modal.querySelector('button')!.onclick = () => modal.remove()
                                    }
                                  } catch (error) {
                                    console.error('查询最新持仓失败:', error)
                                    modal.innerHTML = `
                                      <div class="bg-white rounded-lg shadow-xl max-w-5xl max-h-[85vh] overflow-auto p-6 flex flex-col items-center justify-center min-w-[600px] min-h-[300px]">
                                        <div class="text-red-500 mb-4">
                                          <svg class="w-12 h-12 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
                                          </svg>
                                        </div>
                                        <p class="text-sm text-red-600 text-center">查询最新持仓失败</p>
                                        <button class="mt-4 px-4 py-2 bg-gray-200 text-gray-700 rounded hover:bg-gray-300 text-sm">关闭</button>
                                      </div>
                                    `
                                    modal.querySelector('button')!.onclick = () => modal.remove()
                                  }
                                }}
                              >
                                查询最新
                              </button>
                            </div>
                          )
                        })()}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
