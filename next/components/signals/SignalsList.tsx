'use client'

import { useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { RefreshCw, Radar, Clock, TrendingUp, User } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { formatNumber } from '@/utils/formatters'
import { identifyMarket, MARKETS } from '@/config/markets'

interface Position {
  trader_id: string
  trader_name?: string
  smart_score: number
  smart_level: string
  smart_label: string
  market: string
  question: string
  current_value: number
  invested_usd: number
  unrealized_gain_usd: number
  confidence_ratio: number | null
}

interface Signal {
  event_id: string
  event_title: string
  event_time: string
  tags: string
  positions: Position[]
}

export function SignalsList() {
  const [minScore, setMinScore] = useState(60)
  const [market, setMarket] = useState('')
  const [onlyExpert, setOnlyExpert] = useState(true)
  const [hideEnded, setHideEnded] = useState(true)
  const [onlyToday, setOnlyToday] = useState(true)

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['signals', minScore, market],
    queryFn: async () => {
      const params = new URLSearchParams({ minScore: String(minScore) })
      if (market) params.append('market', market)
      const res = await fetch(`/api/signals?${params}`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
    staleTime: Infinity,
  })

  const refreshMarketMutation = useMutation({
    mutationFn: async (marketToRefresh: string) => {
      const params = new URLSearchParams({ market: marketToRefresh })
      const res = await fetch(`/api/profiles/refresh?${params}`, {
        method: 'POST',
      })
      if (!res.ok) throw new Error('刷新失败')
      return res.json()
    },
    onSuccess: (data) => {
      toast.success(`${data.message}，成功 ${data.success} 个用户`)
      refetch()
    },
    onError: (error: any) => {
      toast.error(error.message || '刷新失败')
    },
  })

  const signals: Signal[] = data?.signals || []

  // 接口返回的是北京时间字符串，直接解析即可
  const parseTime = (timeStr: string) => new Date(timeStr.replace(' ', 'T'))
  // 获取当前北京时间（与接口时间格式一致）
  const getNow = () => {
    const now = new Date()
    const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
    // 返回一个"假装是本地时间"的 Date，这样和 parseTime 的结果可以直接比较
    return new Date(
      beijing.getFullYear(),
      beijing.getMonth(),
      beijing.getDate(),
      beijing.getHours(),
      beijing.getMinutes(),
      beijing.getSeconds()
    )
  }
  // 格式化比赛时间（即将开始/进行中/已结束）
  const formatEventTime = (timeStr: string) => {
    if (!timeStr) return { text: '未知', status: 'unknown' }
    try {
      const startTime = parseTime(timeStr)
      const now = getNow()
      const diffMs = startTime.getTime() - now.getTime()
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
      const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60))
      const endTime = new Date(startTime.getTime() + 3 * 60 * 60 * 1000)
      if (now > endTime) return { text: '已结束', status: 'ended' }
      if (diffMs < 0) return { text: '进行中', status: 'live' }
      if (diffHours < 1) return { text: `${diffMins}分钟后`, status: 'soon' }
      if (diffHours < 24) return { text: `${diffHours}小时后`, status: 'upcoming' }
      return { text: startTime.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' }), status: 'upcoming' }
    } catch {
      return { text: timeStr, status: 'unknown' }
    }
  }

  // 状态样式
  const getStatusStyle = (status: string) => {
    switch (status) {
      case 'live':
        return 'text-red-600 font-bold'
      case 'soon':
        return 'text-orange-600 font-medium'
      case 'ended':
        return 'text-gray-400'
      default:
        return 'text-orange-600'
    }
  }

  // 判断比赛是否已结束
  const isEventEnded = (timeStr: string) => {
    if (!timeStr) return false
    try {
      const startTime = parseTime(timeStr)
      const endTime = new Date(startTime.getTime() + 3 * 60 * 60 * 1000)
      return getNow() > endTime
    } catch {
      return false
    }
  }
  // 判断比赛是否是明天及以后
  const isFutureEvent = (timeStr: string) => {
    if (!timeStr) return false
    try {
      const eventTime = parseTime(timeStr)
      const now = getNow()
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0)
      return eventTime >= todayEnd
    } catch {
      return false
    }
  }

  // 过滤比赛
  let filteredSignals = signals
  if (hideEnded) filteredSignals = filteredSignals.filter((s) => !isEventEnded(s.event_time))
  if (onlyToday) filteredSignals = filteredSignals.filter((s) => !isFutureEvent(s.event_time))

  // 等级徽章样式
  const getLevelBadgeClass = (level: string) => {
    switch (level) {
      case 'ELITE':
        return 'bg-red-100 text-red-800 border-red-200'
      case 'SHARP':
        return 'bg-blue-100 text-blue-800 border-blue-200'
      case 'SKILLED':
        return 'bg-green-100 text-green-800 border-green-200'
      default:
        return 'bg-gray-100 text-gray-800 border-gray-200'
    }
  }

  // 提取比赛方向（从 question 中）
  const getDirection = (question: string) => {
    if (!question) return null
    const match = question.match(/Will (.+?) win/i)
    return match ? match[1] : question
  }

  // 从 tags 识别比赛市场
  const getEventMarket = (tags: string) => {
    const market = identifyMarket(tags)
    return market === 'Other' ? null : market
  }

  // 信心指数颜色
  const getConfidenceColor = (ratio: number | null) => {
    if (ratio === null) return 'text-gray-400'
    if (ratio >= 2) return 'text-red-600 font-medium'
    if (ratio >= 0.7) return 'text-gray-700'
    return 'text-gray-400'
  }

  // 排序持仓：匹配市场的专家优先
  const sortPositions = (positions: Position[], eventMarket: string | null) => {
    if (!eventMarket) return positions
    return [...positions].sort((a, b) => {
      const aMatch = a.market === eventMarket ? 1 : 0
      const bMatch = b.market === eventMarket ? 1 : 0
      if (aMatch !== bMatch) return bMatch - aMatch // 匹配的排前面
      return b.smart_score - a.smart_score // 同类按分数排
    })
  }

  return (
    <div className="space-y-3">
      {/* 头部 */}
      <div className="bg-white rounded-lg shadow-sm p-3">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <Radar className="w-5 h-5 text-primary-600" />
            <h1 className="text-lg font-bold text-gray-900">持仓雷达</h1>
            <span className="text-xs text-gray-400">高分用户活跃持仓</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => refreshMarketMutation.mutate(market)}
              disabled={refreshMarketMutation.isPending || isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-orange-600 text-white rounded hover:bg-orange-700 disabled:bg-gray-300 font-medium"
            >
              <RefreshCw className={`w-4 h-4 ${refreshMarketMutation.isPending ? 'animate-spin' : ''}`} />
              手动采集
            </button>
          </div>
        </div>
        {/* 筛选器 */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <select
            value={minScore}
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="px-2 py-1 border rounded"
          >
            <option value={50}>50+ SKILLED</option>
            <option value={55}>55+ SHARP</option>
            <option value={60}>60+ SHARP</option>
            <option value={70}>70+ ELITE</option>
          </select>
          <select value={market} onChange={(e) => setMarket(e.target.value)} className="px-2 py-1 border rounded">
            <option value="">全部市场</option>
            {MARKETS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setOnlyExpert(!onlyExpert)}
            className={`px-2 py-1 rounded border ${
              onlyExpert ? 'bg-yellow-100 border-yellow-400 text-yellow-700' : 'border-gray-300 text-gray-600'
            }`}
          >
            ★ 仅本领域
          </button>
          <button
            onClick={() => setHideEnded(!hideEnded)}
            className={`px-2 py-1 rounded border ${
              hideEnded ? 'bg-green-100 border-green-400 text-green-700' : 'border-gray-300 text-gray-600'
            }`}
          >
            隐藏已结束
          </button>
          <button
            onClick={() => setOnlyToday(!onlyToday)}
            className={`px-2 py-1 rounded border ${
              onlyToday ? 'bg-blue-100 border-blue-400 text-blue-700' : 'border-gray-300 text-gray-600'
            }`}
          >
            仅看今天
          </button>
          <span className="text-gray-400">{filteredSignals.length} 场比赛</span>
        </div>
      </div>

      {/* 信号列表 */}
      {isLoading ? (
        <div className="bg-white rounded-lg shadow-sm p-6 text-center">
          <RefreshCw className="w-5 h-5 animate-spin mx-auto text-primary-600" />
        </div>
      ) : filteredSignals.length === 0 ? (
        <div className="bg-white rounded-lg shadow-sm p-6 text-center text-gray-500 text-sm">暂无信号</div>
      ) : (
        <div className="space-y-2">
          {filteredSignals.map((signal) => {
            const eventMarket = getEventMarket(signal.tags)
            const sortedPositions = sortPositions(signal.positions, eventMarket)
            // 筛选：只显示本领域专家
            const filteredPositions =
              onlyExpert && eventMarket ? sortedPositions.filter((p) => p.market === eventMarket) : sortedPositions
            if (filteredPositions.length === 0) return null
            return (
              <div key={signal.event_id} className="bg-white rounded-lg shadow-sm overflow-hidden">
                {/* 比赛标题 */}
                <div className="px-3 py-2 bg-gray-50 border-b flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {eventMarket && (
                      <span className="px-2 py-1 bg-primary-600 text-white text-xs font-bold rounded flex-shrink-0">
                        {eventMarket}
                      </span>
                    )}
                    <Link
                      href={`/event/${signal.event_id}`}
                      className="text-sm font-medium text-gray-900 hover:text-primary-600 truncate"
                    >
                      {signal.event_title}
                    </Link>
                    <span className="text-xs text-gray-400 flex-shrink-0">
                      {signal.event_time
                        ? (() => {
                            const t = parseTime(signal.event_time)
                            const m = String(t.getMonth() + 1).padStart(2, '0')
                            const d = String(t.getDate()).padStart(2, '0')
                            const h = String(t.getHours()).padStart(2, '0')
                            const min = String(t.getMinutes()).padStart(2, '0')
                            return `${m}-${d} ${h}:${min}`
                          })()
                        : ''}
                    </span>
                  </div>
                  {(() => {
                    const { text, status } = formatEventTime(signal.event_time)
                    return (
                      <div className={`flex items-center gap-1 text-xs flex-shrink-0 ${getStatusStyle(status)}`}>
                        <Clock className="w-3 h-3" />
                        {text}
                      </div>
                    )
                  })()}
                </div>
                {/* 持仓列表 */}
                <div className="divide-y divide-gray-100">
                  {filteredPositions.map((pos, idx) => {
                    const isExpert = eventMarket && pos.market === eventMarket
                    const confidenceColor = getConfidenceColor(pos.confidence_ratio)
                    return (
                      <div
                        key={idx}
                        className={`px-3 py-2 flex items-center gap-3 text-xs ${isExpert ? 'bg-yellow-50' : ''}`}
                      >
                        {/* 用户 */}
                        <Link
                          href={`/profiles/${pos.trader_id}`}
                          className="flex items-center gap-1.5 w-40 flex-shrink-0"
                        >
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] ${getLevelBadgeClass(
                              pos.smart_level
                            )} ${isExpert ? 'ring-1 ring-yellow-400' : ''}`}
                          >
                            {pos.smart_score.toFixed(0)}
                            <sub className="text-[8px] ml-0.5 opacity-50">{pos.market}</sub>
                          </span>
                          <span className="text-gray-900 truncate">{pos.trader_name || pos.trader_id.slice(0, 8)}</span>
                          {isExpert && <span className="text-yellow-600">★</span>}
                        </Link>
                        {/* 方向 */}
                        <div className="flex-1 text-gray-700 truncate">
                          {getDirection(pos.question) || pos.question}
                        </div>
                        {/* 金额 + 信心 */}
                        <div className="text-right flex-shrink-0 flex items-center justify-end gap-2">
                          <span className="text-gray-900 font-medium">${formatNumber(pos.invested_usd)}</span>
                          <span className={`${confidenceColor} text-xs w-10 text-right`}>
                            {pos.confidence_ratio ? `${pos.confidence_ratio.toFixed(1)}x` : '--'}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
