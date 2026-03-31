'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Clock, TrendingUp, TrendingDown, Sparkles } from 'lucide-react'
import Link from 'next/link'
import Image from 'next/image'
import { toast } from 'sonner'
import { PCLayout } from '@/components/layout/PCLayout'
import { MARKETS, identifyMarket, getMarketColor } from '@/config/markets'
import { formatEndDate } from '@/utils/formatters'

interface MonitorConfig {
  market: string
  enabled: number
  min_score: number
}

interface Position {
  event_id: string
  trader_id: string
  asset: string
  title: string
  outcome: string
  size: number
  current_value: number
  smart_score: number
  market_type: string
  first_seen_at: string
  updated_at: string
  changeType: 'new' | 'increase' | 'decrease' | null
  remark: string | null
  confidence_ratio?: number
  size_history?: string
}

interface EventInfo {
  event_id: string
  title: string
  enddate: string
  tags: string
  slug: string
  volume: number
  icon: string | null
}

const SCORE_OPTIONS = [0, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75]

const DISPLAY_SCORE_OPTIONS = [0, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75]

/**
 * 简化展示 size_history
 * 100000;105360;105399;199999 → 100k ↑ 199k
 * 变化小于 10% 的步骤会被省略
 */
function formatSizeHistory(sizeHistory: string | undefined): string | null {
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

export default function MonitorPage() {
  const queryClient = useQueryClient()
  const [countdown, setCountdown] = useState(30)
  const [localConfigs, setLocalConfigs] = useState<Record<string, { enabled: boolean; minScore: number }>>({})
  const [configDirty, setConfigDirty] = useState(false)
  const [displayMinScore, setDisplayMinScore] = useState(0)
  const [showFinished, setShowFinished] = useState(false)
  const [showConfigPanel, setShowConfigPanel] = useState(false)
  const [expandedTraders, setExpandedTraders] = useState<Set<string>>(new Set())
  const [expandAll, setExpandAll] = useState(false)
  const [expandedEvents, setExpandedEvents] = useState<Set<string>>(new Set())

  // 获取配置
  const { data: configData } = useQuery({
    queryKey: ['monitor-config'],
    queryFn: async () => {
      const res = await fetch('/api/smart-money/monitor/config')
      return res.json()
    },
  })

  // 初始化本地配置
  useEffect(() => {
    if (configData?.configs) {
      const configs: Record<string, { enabled: boolean; minScore: number }> = {}
      for (const c of configData.configs as MonitorConfig[]) {
        configs[c.market] = { enabled: c.enabled === 1, minScore: c.min_score }
      }
      // 补充未配置的联赛（MARKETS 是数组）
      for (const m of MARKETS) {
        if (!configs[m.id]) {
          configs[m.id] = { enabled: false, minScore: 70 }
        }
      }
      setLocalConfigs(configs)
    } else {
      // 首次加载，初始化所有联赛
      const configs: Record<string, { enabled: boolean; minScore: number }> = {}
      for (const m of MARKETS) {
        configs[m.id] = { enabled: false, minScore: 70 }
      }
      setLocalConfigs(configs)
    }
  }, [configData])

  // 获取启用的联赛
  const enabledMarkets = Object.entries(localConfigs)
    .filter(([, v]) => v.enabled)
    .map(([k]) => k)

  // 获取监控数据
  const {
    data: monitorData,
    refetch,
    isLoading,
  } = useQuery({
    queryKey: ['monitor-data', enabledMarkets.join(',')],
    queryFn: async () => {
      if (enabledMarkets.length === 0) return { events: [], positions: [] }
      const res = await fetch(`/api/smart-money/monitor?markets=${enabledMarkets.join(',')}`)
      return res.json()
    },
    refetchInterval: 30 * 1000,
    enabled: enabledMarkets.length > 0,
  })

  // 倒计时
  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 30 : prev - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  // 保存配置
  const saveConfigMutation = useMutation({
    mutationFn: async () => {
      const configs = Object.entries(localConfigs).map(([market, v]) => ({
        market,
        enabled: v.enabled,
        minScore: v.minScore,
      }))
      const res = await fetch('/api/smart-money/monitor/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configs }),
      })
      return res.json()
    },
    onSuccess: () => {
      toast.success('配置已保存')
      setConfigDirty(false)
      queryClient.invalidateQueries({ queryKey: ['monitor-config'] })
      refetch()
    },
    onError: () => toast.error('保存失败'),
  })

  // 切换联赛启用状态
  const toggleMarket = (market: string) => {
    setLocalConfigs((prev) => ({
      ...prev,
      [market]: { ...prev[market], enabled: !prev[market]?.enabled },
    }))
    setConfigDirty(true)
  }

  // 修改分数阈值
  const setMinScore = (market: string, score: number) => {
    setLocalConfigs((prev) => ({
      ...prev,
      [market]: { ...prev[market], minScore: score },
    }))
    setConfigDirty(true)
  }

  // 按比赛分组持仓
  const rawEvents: EventInfo[] = monitorData?.events || []
  const positions: Position[] = monitorData?.positions || []
  const positionsByEvent = new Map<string, Position[]>()
  for (const pos of positions) {
    if (!positionsByEvent.has(pos.event_id)) {
      positionsByEvent.set(pos.event_id, [])
    }
    positionsByEvent.get(pos.event_id)!.push(pos)
  }

  // 解析 UTC 时间（统一处理）
  const parseUtcTime = (s: string) => {
    if (!s) return 0
    const normalized = s.replace(' ', 'T').replace(/Z$/, '') + 'Z'
    return new Date(normalized).getTime()
  }

  // 过滤：只显示有聪明钱持仓的比赛
  const eventsWithPositions = rawEvents.filter(
    (e) => positionsByEvent.has(e.event_id) && (positionsByEvent.get(e.event_id)?.length || 0) > 0
  )

  // 排序：未结束在前（按时间正序），已结束在后（按时间倒序，最近结束的在前）
  const now = Date.now()
  const events = [...eventsWithPositions].sort((a, b) => {
    const timeA = parseUtcTime(a.enddate)
    const timeB = parseUtcTime(b.enddate)
    const elapsedA = now - timeA
    const elapsedB = now - timeB
    // 开赛后超过 3.5 小时视为已结束
    const isFinishedA = elapsedA > 3.5 * 60 * 60 * 1000
    const isFinishedB = elapsedB > 3.5 * 60 * 60 * 1000
    // 已结束的排后面
    if (isFinishedA && !isFinishedB) return 1
    if (!isFinishedA && isFinishedB) return -1
    // 已结束区：按时间倒序（最近结束的在前）
    if (isFinishedA && isFinishedB) return timeB - timeA
    // 未结束区：按时间正序（即将开始的在前）
    return timeA - timeB
  })

  // 解析 UTC 时间（与 EventCard 一致）
  const parseUtc = (s: string) => new Date(s.replace(' ', 'T').replace(/Z$/, '') + 'Z')

  // 获取比赛状态（3.5小时后视为已结束）
  const getEventStatus = (enddate: string) => {
    if (!enddate) return { isLive: false, isUpcoming: false, isFinished: false }
    const eventTime = parseUtc(enddate)
    if (isNaN(eventTime.getTime())) return { isLive: false, isUpcoming: false, isFinished: false }
    const now = new Date()
    const elapsed = now.getTime() - eventTime.getTime()
    const isLive = elapsed > -30 * 60 * 1000 && elapsed < 3.5 * 60 * 60 * 1000 // 赛前 30 分钟 ~ 开赛后 3.5 小时
    const isUpcoming = elapsed < -30 * 60 * 1000 // 赛前超过 30 分钟
    const isFinished = elapsed >= 3.5 * 60 * 60 * 1000 // 开赛后超过 3.5 小时
    return { isLive, isUpcoming, isFinished }
  }

  // 获取变化图标
  const getChangeIcon = (changeType: string | null) => {
    if (changeType === 'new') return <Sparkles className="w-4 h-4 text-green-500" />
    if (changeType === 'increase') return <TrendingUp className="w-4 h-4 text-blue-500" />
    if (changeType === 'decrease') return <TrendingDown className="w-4 h-4 text-red-500" />
    return null
  }

  // 获取分数颜色（与 ProfileCard 一致）
  const getScoreColor = (score: number) => {
    if (score >= 69) return 'bg-red-100 text-red-600'
    if (score >= 55) return 'bg-blue-100 text-blue-600'
    if (score >= 40) return 'bg-green-100 text-green-600'
    if (score >= 25) return 'bg-yellow-100 text-yellow-600'
    if (score >= 10) return 'bg-orange-100 text-orange-500'
    return 'bg-gray-100 text-gray-400'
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

  // 计算低分聪明钱的一致性方向
  const getLowScoreConsensus = (positions: Position[], minScore: number) => {
    if (minScore === 0) return null // 显示全部时不需要提示
    const lowScorePositions = positions.filter((p) => (p.smart_score || 0) < minScore && (p.smart_score || 0) >= 40)
    if (lowScorePositions.length < 2) return null // 至少2人才有意义
    // 按 outcome 分组统计
    const outcomeStats = new Map<string, { count: number; value: number }>()
    for (const pos of lowScorePositions) {
      const outcome = pos.outcome || 'Unknown'
      const stats = outcomeStats.get(outcome) || { count: 0, value: 0 }
      stats.count++
      stats.value += pos.current_value || 0
      outcomeStats.set(outcome, stats)
    }
    // 找出占比最高的方向
    let maxOutcome = ''
    let maxStats = { count: 0, value: 0 }
    let totalCount = 0
    let totalValue = 0
    for (const [outcome, stats] of Array.from(outcomeStats.entries())) {
      totalCount += stats.count
      totalValue += stats.value
      if (stats.count > maxStats.count || (stats.count === maxStats.count && stats.value > maxStats.value)) {
        maxOutcome = outcome
        maxStats = stats
      }
    }
    // 判断是否强烈一致：占比 >= 70% 且人数 >= 2
    const ratio = totalCount > 0 ? maxStats.count / totalCount : 0
    if (ratio >= 0.7 && maxStats.count >= 2) {
      return { outcome: maxOutcome, count: maxStats.count, value: maxStats.value, total: totalCount }
    }
    return null
  }

  const renderEventCard = (event: EventInfo) => {
    const allPositions = positionsByEvent.get(event.event_id) || []
    // 点击"全部"或全局展开时显示全量数据，否则按分数过滤
    const isEventExpanded = expandAll || expandedEvents.has(event.event_id)
    const eventPositions =
      isEventExpanded || displayMinScore === 0
        ? allPositions
        : allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore)
    if (eventPositions.length === 0) return null

    // 计算低分一致性（仅在非展开时显示）
    const lowScoreConsensus = isEventExpanded ? null : getLowScoreConsensus(allPositions, displayMinScore)
    // 判断是否有被过滤掉的数据（用于决定是否显示"全部"按钮）
    const hasHiddenPositions = displayMinScore > 0 && allPositions.length > eventPositions.length

    const marketId = identifyMarket(event.tags || '')
    const marketColor = getMarketColor(marketId)
    const status = getEventStatus(event.enddate)

    const groupedByTrader = new Map<string, Position[]>()
    for (const pos of eventPositions) {
      const traderId = pos.trader_id
      if (!groupedByTrader.has(traderId)) {
        groupedByTrader.set(traderId, [])
      }
      groupedByTrader.get(traderId)!.push(pos)
    }

    const traderGroups = Array.from(groupedByTrader.entries()).map(([traderId, positions]) => {
      const sorted = positions.sort((a, b) => b.current_value - a.current_value)
      return {
        traderId,
        mainPosition: sorted[0],
        otherPositions: sorted.slice(1),
      }
    })

    traderGroups.sort((a, b) => b.mainPosition.current_value - a.mainPosition.current_value)

    const renderPositionRow = (
      pos: Position & { _otherCount?: number },
      isSubPosition: boolean = false,
      hasMultiple: boolean = false,
      onToggle?: () => void
    ) => {
      return (
        <div
          key={`${pos.trader_id}-${pos.asset}-${isSubPosition ? 'sub' : 'main'}`}
          className={`flex items-center gap-2 px-3 py-2 rounded ${
            pos.changeType === 'new'
              ? 'bg-green-50'
              : pos.changeType === 'decrease'
              ? 'bg-red-50'
              : isSubPosition
              ? 'bg-amber-50/50 ml-6 border-l-2 border-amber-200'
              : 'bg-white'
          }`}
        >
          <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${getScoreColor(pos.smart_score || 0)}`}>
            {pos.smart_score?.toFixed(0)}
          </span>
          {!isSubPosition ? (
            <Link
              href={`/profiles/${pos.trader_id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-gray-900 hover:text-primary-600"
              style={{ minWidth: '70px', maxWidth: '70px' }}
            >
              {pos.trader_id.slice(-4)}
            </Link>
          ) : (
            <span style={{ minWidth: '70px', maxWidth: '70px' }} />
          )}
          <div
            className={`flex items-center gap-1 text-sm ${
              !isSubPosition && hasMultiple ? 'cursor-pointer hover:bg-amber-50 px-1 -mx-1 rounded' : ''
            }`}
            onClick={!isSubPosition && hasMultiple && onToggle ? onToggle : undefined}
          >
            {(() => {
              if (!pos.title) return null
              if (pos.title === event.title) return null
              // 找共同前缀，如果超过一半长度则只显示差异部分
              const minLen = Math.min(pos.title.length, event.title.length)
              let commonLen = 0
              for (let i = 0; i < minLen; i++) {
                if (pos.title[i] === event.title[i]) commonLen++
                else break
              }
              // 共同前缀超过 pos.title 一半，只显示差异部分
              if (commonLen > pos.title.length * 0.5) {
                const suffix = pos.title
                  .slice(commonLen)
                  .trim()
                  .replace(/^[:\s-]+/, '')
                if (!suffix) return null
                return <span className="text-gray-700">{suffix}</span>
              }
              return <span className="text-gray-700">{pos.title}</span>
            })()}
            <span className="text-gray-600">
              {(() => {
                if (!pos.title) return pos.outcome || 'N/A'
                if (pos.title === event.title) return pos.outcome || 'N/A'
                // 找共同前缀判断是否需要加括号
                const minLen = Math.min(pos.title.length, event.title.length)
                let commonLen = 0
                for (let i = 0; i < minLen; i++) {
                  if (pos.title[i] === event.title[i]) commonLen++
                  else break
                }
                if (commonLen > pos.title.length * 0.5) return `(${pos.outcome || 'N/A'})`
                return `(${pos.outcome || 'N/A'})`
              })()}
            </span>
            {!isSubPosition && hasMultiple && (
              <span className="bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full text-[10px] font-bold flex-shrink-0">
                +{pos._otherCount} 展开
              </span>
            )}
          </div>
          {!isSubPosition && pos.remark && (
            <span className="text-sm font-bold text-red-600" title={pos.remark}>
              {pos.remark}
            </span>
          )}
          <div className="flex items-center gap-2 ml-auto flex-shrink-0">
            {getChangeIcon(pos.changeType)}
            <div className="text-right relative group/size" style={{ minWidth: '50px' }}>
              <span className="text-sm font-bold text-gray-900 cursor-default">
                {pos.size >= 1000 ? `${(pos.size / 1000).toFixed(1)}K` : Math.round(pos.size)}
              </span>
              {/* 简化历史链展示 */}
              {(() => {
                const historyText = formatSizeHistory(pos.size_history)
                return historyText ? (
                  <span className="text-[10px] text-gray-400 ml-1.5 font-normal">
                    {historyText}
                  </span>
                ) : null
              })()}
              {pos.size_history && pos.size_history.includes(';') && (
                <div className="absolute bottom-full right-0 mb-1 hidden group-hover/size:block z-20">
                  <div className="bg-white border border-gray-200 rounded-lg px-3 py-2 shadow-lg whitespace-nowrap">
                    <div className="flex items-end gap-1 h-12">
                      {(() => {
                        const sizes = pos.size_history
                          .split(';')
                          .map((s) => parseInt(s))
                          .filter((s) => !isNaN(s))
                        const maxSize = Math.max(...sizes)
                        return sizes.map((s, i) => {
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
                            .split(';')
                            .map((s) => parseInt(s))
                            .filter((s) => !isNaN(s))
                          const first = sizes[0]
                          return first >= 1000 ? `${(first / 1000).toFixed(1)}K` : first
                        })()}
                      </span>
                      <span>→</span>
                      <span className="font-medium text-gray-700">
                        {pos.size >= 1000 ? `${(pos.size / 1000).toFixed(1)}K` : Math.round(pos.size)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="text-right" style={{ minWidth: '45px' }}>
              <span className="text-sm font-bold text-green-600">
                $
                {pos.current_value >= 1000
                  ? `${(pos.current_value / 1000).toFixed(1)}K`
                  : Math.round(pos.current_value)}
              </span>
            </div>
            {pos.confidence_ratio !== undefined && pos.confidence_ratio !== null && (
              <div className="text-right" style={{ minWidth: '90px' }}>
                <span
                  className={`text-xs ${getConfidenceStyle(pos.confidence_ratio).color}`}
                >
                  {getConfidenceStyle(pos.confidence_ratio).label}{pos.confidence_ratio.toFixed(1)}x
                </span>
              </div>
            )}
          </div>
        </div>
      )
    }

    return (
      <div key={event.event_id} className="bg-gray-50 rounded-lg p-3 relative">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            {event.icon ? (
              <div
                onClick={() => {
                  const url = event.slug
                    ? `https://polymarket.com/event/${event.slug}`
                    : `https://polymarketanalytics.com/markets/${event.event_id}`
                  window.open(url, '_blank')
                }}
                className="w-5 h-5 min-w-[20px] min-h-[20px] rounded object-cover flex-shrink-0 hover:opacity-80 transition-opacity cursor-pointer"
                title={event.slug ? '在 Polymarket 查看' : '在 Polymarket Analytics 查看'}
              >
                <Image
                  src={event.icon}
                  alt={marketId}
                  width={20}
                  height={20}
                  className="w-full h-full rounded object-cover"
                  unoptimized
                />
              </div>
            ) : (
              <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${marketColor}`}>{marketId}</span>
            )}
            <Link
              href={`/event/${event.event_id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-gray-900 hover:text-blue-600"
            >
              {event.title}
            </Link>
            <span className="text-xs text-gray-700">{formatEndDate(event.enddate)}</span>
            {(hasHiddenPositions || isEventExpanded) && (
              <button
                onClick={() => {
                  setExpandedEvents((prev) => {
                    const next = new Set(prev)
                    if (next.has(event.event_id)) {
                      next.delete(event.event_id)
                    } else {
                      next.add(event.event_id)
                    }
                    return next
                  })
                }}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                  isEventExpanded ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                }`}
              >
                {isEventExpanded ? '收起' : '全部'}
              </button>
            )}
            {status.isFinished && (
              <span className="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-600 font-medium">已结束</span>
            )}
            {lowScoreConsensus && (
              <span
                className="text-xs px-1.5 py-0.5 rounded bg-purple-100 text-purple-700"
                title={`低分一致: ${lowScoreConsensus.count}/${lowScoreConsensus.total}人 $${
                  lowScoreConsensus.value >= 1000
                    ? (lowScoreConsensus.value / 1000).toFixed(1) + 'K'
                    : Math.round(lowScoreConsensus.value)
                }`}
              >
                ⭐ {lowScoreConsensus.outcome}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>${(event.volume / 1000).toFixed(1)}K</span>
          </div>
        </div>
        {status.isLive && (
          <div className="absolute bottom-0 right-0 w-4 h-4 bg-gradient-to-tl from-purple-500 to-purple-400 rounded-tl-xl rounded-br-lg shadow-sm" />
        )}
        <div className="flex flex-col gap-1">
          {traderGroups.map((group) => {
            const expandKey = `${event.event_id}-${group.traderId}`
            const isExpanded = expandAll || expandedEvents.has(event.event_id) || expandedTraders.has(expandKey)
            const hasMultiple = group.otherPositions.length > 0
            const toggleExpand = () => {
              setExpandedTraders((prev) => {
                const next = new Set(prev)
                if (next.has(expandKey)) {
                  next.delete(expandKey)
                } else {
                  next.add(expandKey)
                }
                return next
              })
            }
            const mainPosWithCount = { ...group.mainPosition, _otherCount: group.otherPositions.length }

            return (
              <div key={`group-${group.traderId}`}>
                {renderPositionRow(mainPosWithCount, false, hasMultiple, toggleExpand)}
                {isExpanded &&
                  group.otherPositions.map((pos, subIdx) => renderPositionRow(pos, true, false, undefined))}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <PCLayout>
      <div className="fixed inset-x-0 top-20 bottom-0 bg-white overflow-y-auto" style={{ margin: '0 8px 8px 8px' }}>
        {/* 工具栏 */}
        <div className="sticky top-0 z-10 bg-white border-b">
          <div className="p-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-700">
              比赛 (
              {
                events.filter((event) => {
                  if (!showFinished) {
                    const status = getEventStatus(event.enddate)
                    return !status.isFinished
                  }
                  return true
                }).length
              }
              场)
            </h2>
            <div className="flex items-center gap-3">
              {/* 配置面板开关 */}
              <button
                onClick={() => setShowConfigPanel(!showConfigPanel)}
                className={`flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded-lg transition-colors ${
                  showConfigPanel ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                <span className={showConfigPanel ? 'text-blue-600' : 'text-gray-400'}>
                  {showConfigPanel ? '✓' : '○'}
                </span>
                <span>配置</span>
              </button>
              {/* 展开全部/收起全部 */}
              <button
                onClick={() => {
                  setExpandAll(!expandAll)
                  setExpandedTraders(new Set())
                }}
                className={`flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded-lg transition-colors ${
                  expandAll ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                <span className={expandAll ? 'text-blue-600' : 'text-gray-400'}>{expandAll ? '✓' : '○'}</span>
                <span>{expandAll ? '收起' : '展开'}</span>
              </button>
              {/* 显示已结束比赛开关 */}
              <button
                onClick={() => setShowFinished(!showFinished)}
                className={`flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded-lg transition-colors ${
                  showFinished ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                <span className={showFinished ? 'text-red-600' : 'text-gray-400'}>{showFinished ? '✓' : '○'}</span>
                <span>已结束</span>
              </button>
              {/* 显示分数筛选 */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-gray-500">显示</span>
                <select
                  value={displayMinScore}
                  onChange={(e) => setDisplayMinScore(parseInt(e.target.value))}
                  className="text-xs border rounded px-2 py-1 bg-white"
                >
                  {DISPLAY_SCORE_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s === 0 ? '全部' : `≥${s}`}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          {/* 配置面板 - 下拉式 */}
          {showConfigPanel && (
            <div className="p-3 bg-gray-50 border-b">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-gray-600">联赛配置</span>
                {configDirty && (
                  <button
                    onClick={() => saveConfigMutation.mutate()}
                    disabled={saveConfigMutation.isPending}
                    className="px-2 py-0.5 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                  >
                    {saveConfigMutation.isPending ? '保存...' : '保存'}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 md:grid-cols-8 gap-1.5">
                {MARKETS.map((market) => {
                  const config = localConfigs[market.id] || { enabled: false, minScore: 70 }
                  return (
                    <button
                      key={market.id}
                      onClick={() => toggleMarket(market.id)}
                      className={`px-2 py-1 text-xs font-medium rounded transition-all flex items-center justify-center gap-1 ${
                        config.enabled
                          ? 'bg-primary-600 text-white'
                          : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
                      }`}
                    >
                      {market.emoji}
                      <span>{market.name}</span>
                      {config.enabled && (
                        <select
                          value={config.minScore}
                          onChange={(e) => {
                            e.stopPropagation()
                            setMinScore(market.id, parseInt(e.target.value))
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="ml-0.5 text-xs bg-white/20 border-0 rounded px-0.5 py-0 text-white"
                        >
                          {SCORE_OPTIONS.map((s) => (
                            <option key={s} value={s} className="text-gray-800">
                              {s}
                            </option>
                          ))}
                        </select>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* 比赛列表 */}
        {events.length === 0 ? (
          <div className="p-8 text-center text-gray-400">
            {enabledMarkets.length === 0 ? '请选择要监控的联赛' : '暂无比赛数据'}
          </div>
        ) : (
          <div>
            {/* 未结束的比赛 */}
            {(() => {
              const unfinishedEvents = events
                .filter((event) => {
                  const status = getEventStatus(event.enddate)
                  return !status.isFinished
                })
                .filter((event) => {
                  const allPositions = positionsByEvent.get(event.event_id) || []
                  const eventPositions =
                    displayMinScore > 0
                      ? allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore)
                      : allPositions
                  return eventPositions.length > 0
                })

              if (unfinishedEvents.length === 0) return null

              return (
                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-2 gap-3 p-3">
                  {unfinishedEvents.map((event) => renderEventCard(event))}
                </div>
              )
            })()}

            {/* 分隔线 */}
            {showFinished &&
              (() => {
                const hasUnfinished =
                  events
                    .filter((event) => {
                      const status = getEventStatus(event.enddate)
                      return !status.isFinished
                    })
                    .filter((event) => {
                      const allPositions = positionsByEvent.get(event.event_id) || []
                      const eventPositions =
                        displayMinScore > 0
                          ? allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore)
                          : allPositions
                      return eventPositions.length > 0
                    }).length > 0

                const hasFinished =
                  events
                    .filter((event) => {
                      const status = getEventStatus(event.enddate)
                      return status.isFinished
                    })
                    .filter((event) => {
                      const allPositions = positionsByEvent.get(event.event_id) || []
                      const eventPositions =
                        displayMinScore > 0
                          ? allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore)
                          : allPositions
                      return eventPositions.length > 0
                    }).length > 0

                if (hasUnfinished && hasFinished) {
                  return (
                    <div className="flex items-center gap-2 px-3 py-2">
                      <div className="flex-1 h-px bg-red-300"></div>
                      <span className="text-xs text-red-500 font-medium">已结束</span>
                      <div className="flex-1 h-px bg-red-300"></div>
                    </div>
                  )
                }
                return null
              })()}

            {/* 已结束的比赛 */}
            {showFinished &&
              (() => {
                const finishedEvents = events
                  .filter((event) => {
                    const status = getEventStatus(event.enddate)
                    return status.isFinished
                  })
                  .filter((event) => {
                    const allPositions = positionsByEvent.get(event.event_id) || []
                    const eventPositions =
                      displayMinScore > 0
                        ? allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore)
                        : allPositions
                    return eventPositions.length > 0
                  })

                if (finishedEvents.length === 0) return null

                return (
                  <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-2 gap-3 p-3">
                    {finishedEvents.map((event) => renderEventCard(event))}
                  </div>
                )
              })()}
          </div>
        )}
      </div>
    </PCLayout>
  )
}
