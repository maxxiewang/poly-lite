'use client'

import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Settings, TrendingUp, TrendingDown, Sparkles, Zap } from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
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

const DISPLAY_SCORE_OPTIONS = [
  { value: 0, label: '全部' },
  { value: 65, label: '≥65' },
  { value: 66, label: '≥66' },
  { value: 67, label: '≥67' },
  { value: 68, label: '≥68' },
  { value: 69, label: '≥69' },
  { value: 70, label: '≥70' },
  { value: 71, label: '≥71' },
  { value: 72, label: '≥72' },
  { value: 73, label: '≥73' },
  { value: 74, label: '≥74' },
  { value: 75, label: '≥75' },
]

export function MobileMonitorList() {
  const queryClient = useQueryClient()
  const [countdown, setCountdown] = useState(30)
  const [localConfigs, setLocalConfigs] = useState<Record<string, { enabled: boolean; minScore: number }>>({})
  const [configDirty, setConfigDirty] = useState(false)
  const [showConfig, setShowConfig] = useState(false)
  const [showFinished, setShowFinished] = useState(false)
  const [expandedEvents, setExpandedEvents] = useState<Set<string>>(new Set())
  const [expandedTraders, setExpandedTraders] = useState<Set<string>>(new Set())
  const [displayMinScore, setDisplayMinScore] = useState(0)

  const { data: configData } = useQuery({
    queryKey: ['monitor-config'],
    queryFn: async () => {
      const res = await fetch('/api/smart-money/monitor/config')
      return res.json()
    },
  })

  useEffect(() => {
    if (configData?.configs) {
      const configs: Record<string, { enabled: boolean; minScore: number }> = {}
      for (const c of configData.configs as MonitorConfig[]) {
        configs[c.market] = { enabled: c.enabled === 1, minScore: c.min_score }
      }
      for (const m of MARKETS) {
        if (!configs[m.id]) {
          configs[m.id] = { enabled: false, minScore: 70 }
        }
      }
      setLocalConfigs(configs)
    } else {
      const configs: Record<string, { enabled: boolean; minScore: number }> = {}
      for (const m of MARKETS) {
        configs[m.id] = { enabled: false, minScore: 70 }
      }
      setLocalConfigs(configs)
    }
  }, [configData])

  const enabledMarkets = Object.entries(localConfigs)
    .filter(([, v]) => v.enabled)
    .map(([k]) => k)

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

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 30 : prev - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [])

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

  const toggleMarket = (market: string) => {
    setLocalConfigs((prev) => ({
      ...prev,
      [market]: { ...prev[market], enabled: !prev[market]?.enabled },
    }))
    setConfigDirty(true)
  }

  const setMinScore = (market: string, score: number) => {
    setLocalConfigs((prev) => ({
      ...prev,
      [market]: { ...prev[market], minScore: score },
    }))
    setConfigDirty(true)
  }

  const rawEvents: EventInfo[] = monitorData?.events || []
  const positions: Position[] = monitorData?.positions || []
  const positionsByEvent = new Map<string, Position[]>()
  for (const pos of positions) {
    if (!positionsByEvent.has(pos.event_id)) {
      positionsByEvent.set(pos.event_id, [])
    }
    positionsByEvent.get(pos.event_id)!.push(pos)
  }

  const parseUtcTime = (s: string) => {
    if (!s) return 0
    const normalized = s.replace(' ', 'T').replace(/Z$/, '') + 'Z'
    return new Date(normalized).getTime()
  }

  const eventsWithPositions = rawEvents.filter(
    (e) => positionsByEvent.has(e.event_id) && (positionsByEvent.get(e.event_id)?.length || 0) > 0
  )

  const now = Date.now()
  const events = [...eventsWithPositions].sort((a, b) => {
    const timeA = parseUtcTime(a.enddate)
    const timeB = parseUtcTime(b.enddate)
    const elapsedA = now - timeA
    const elapsedB = now - timeB
    const isFinishedA = elapsedA > 3.5 * 60 * 60 * 1000
    const isFinishedB = elapsedB > 3.5 * 60 * 60 * 1000
    if (isFinishedA && !isFinishedB) return 1
    if (!isFinishedA && isFinishedB) return -1
    if (isFinishedA && isFinishedB) return timeB - timeA
    return timeA - timeB
  })

  const getEventStatus = (enddate: string) => {
    if (!enddate) return { isLive: false, isUpcoming: false, isFinished: false }
    const eventTime = parseUtcTime(enddate)
    if (isNaN(eventTime)) return { isLive: false, isUpcoming: false, isFinished: false }
    const elapsed = now - eventTime
    const isLive = elapsed > -30 * 60 * 1000 && elapsed < 3.5 * 60 * 60 * 1000
    const isUpcoming = elapsed < -30 * 60 * 1000
    const isFinished = elapsed >= 3.5 * 60 * 60 * 1000
    return { isLive, isUpcoming, isFinished }
  }

  const getChangeIcon = (changeType: string | null) => {
    if (changeType === 'new') return <Sparkles className="w-3.5 h-3.5 text-green-500" />
    if (changeType === 'increase') return <TrendingUp className="w-3.5 h-3.5 text-blue-500" />
    if (changeType === 'decrease') return <TrendingDown className="w-3.5 h-3.5 text-red-500" />
    return null
  }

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

  const toggleEvent = (eventId: string) => {
    setExpandedEvents((prev) => {
      const next = new Set(prev)
      if (next.has(eventId)) {
        next.delete(eventId)
      } else {
        next.add(eventId)
      }
      return next
    })
  }

  const renderEventCard = (event: EventInfo) => {
    const allPositions = positionsByEvent.get(event.event_id) || []
    const isEventExpanded = expandedEvents.has(event.event_id)
    const eventPositions =
      isEventExpanded || displayMinScore === 0
        ? allPositions
        : allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore)
    if (eventPositions.length === 0) return null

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

    const traderGroups = Array.from(groupedByTrader.entries())
      .map(([traderId, positions]) => ({
        traderId,
        mainPosition: positions.sort((a, b) => b.current_value - a.current_value)[0],
        otherPositions: positions.sort((a, b) => b.current_value - a.current_value).slice(1),
      }))
      .sort((a, b) => b.mainPosition.current_value - a.mainPosition.current_value)

    const totalValue = allPositions.reduce((sum, p) => sum + p.current_value, 0)

    const toggleTrader = (traderId: string) => {
      setExpandedTraders((prev) => {
        const next = new Set(prev)
        const key = `${event.event_id}-${traderId}`
        if (next.has(key)) {
          next.delete(key)
        } else {
          next.add(key)
        }
        return next
      })
    }

    return (
      <div key={event.event_id} className="bg-white rounded-xl p-3 shadow-sm">
        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0 pr-2">
            <div className="flex items-center gap-1.5 mb-1">
              <Link
                href={`/m/event/${event.event_id}`}
                className="text-sm font-medium text-gray-900 line-clamp-2 flex-1 active:text-primary-600"
              >
                {event.title}
              </Link>
            </div>
            <div className="flex items-center gap-2 text-xs text-gray-500 flex-wrap">
              <span>{formatEndDate(event.enddate)}</span>
              {marketId && (
                <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded ${marketColor}`}>{marketId}</span>
              )}
              <div className="flex items-center gap-1 text-gray-600">
                <Zap className="w-3 h-3 text-amber-500" />
                <span className="font-medium">{traderGroups.length}人</span>
              </div>
              {hasHiddenPositions && (
                <button
                  onClick={() => toggleEvent(event.event_id)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                    isEventExpanded ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500'
                  }`}
                >
                  {isEventExpanded ? '收起' : '全部'}
                </button>
              )}
              {status.isLive && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-red-100 text-red-700 rounded-full">
                  <span className="w-1 h-1 bg-red-500 rounded-full animate-pulse"></span>
                  Live
                </span>
              )}
              {status.isFinished && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-gray-100 text-gray-500 rounded-full">
                  已结束
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end flex-shrink-0">
            <div className="text-xs text-gray-500">
              ${totalValue >= 1000 ? (totalValue / 1000).toFixed(1) + 'K' : Math.round(totalValue)}
            </div>
          </div>
        </div>

        <div className="mt-2 pt-2 border-t border-gray-100 space-y-2">
          {traderGroups.map((group) => {
            const expandKey = `${event.event_id}-${group.traderId}`
            const isTraderExpanded = expandedTraders.has(expandKey)
            const hasMultiple = group.otherPositions.length > 0
            return (
              <div key={group.traderId} className="bg-gray-50 rounded-lg p-2">
                <div className="flex items-center gap-2 mb-1.5">
                  <span
                    className={`text-xs font-bold px-1.5 py-0.5 rounded ${getScoreColor(
                      group.mainPosition.smart_score || 0
                    )}`}
                  >
                    {group.mainPosition.smart_score?.toFixed(0)}
                  </span>
                  <span className="text-xs text-gray-600">{group.traderId.slice(-4)}</span>
                  <div className="flex-1" />
                  {getChangeIcon(group.mainPosition.changeType)}
                  <span className="text-xs font-bold text-green-600">
                    $
                    {group.mainPosition.current_value >= 1000
                      ? (group.mainPosition.current_value / 1000).toFixed(1) + 'K'
                      : Math.round(group.mainPosition.current_value)}
                  </span>
                  {group.mainPosition.confidence_ratio !== undefined &&
                    group.mainPosition.confidence_ratio !== null && (
                      <span
                        className={`text-xs ${getConfidenceStyle(group.mainPosition.confidence_ratio).color}`}
                      >
                        {getConfidenceStyle(group.mainPosition.confidence_ratio).label}{group.mainPosition.confidence_ratio.toFixed(1)}x
                      </span>
                    )}
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-gray-700 truncate flex-1">
                      {(() => {
                        const pos = group.mainPosition
                        if (!pos.title || pos.title === event.title) {
                          return pos.outcome || 'N/A'
                        }
                        // 找共同前缀
                        const minLen = Math.min(pos.title.length, event.title.length)
                        let commonLen = 0
                        for (let i = 0; i < minLen; i++) {
                          if (pos.title[i] === event.title[i]) commonLen++
                          else break
                        }
                        // 共同前缀超过一半，只显示差异部分
                        if (commonLen > pos.title.length * 0.5) {
                          const suffix = pos.title
                            .slice(commonLen)
                            .trim()
                            .replace(/^[:\s-]+/, '')
                          if (suffix) {
                            return `${suffix} (${pos.outcome || 'N/A'})`
                          }
                        }
                        return `${pos.title} (${pos.outcome || 'N/A'})`
                      })()}
                    </span>
                    <span className="text-gray-500">
                      {group.mainPosition.size >= 1000
                        ? (group.mainPosition.size / 1000).toFixed(1) + 'K'
                        : Math.round(group.mainPosition.size)}
                    </span>
                  </div>
                  {hasMultiple && (
                    <>
                      {isTraderExpanded &&
                        group.otherPositions.map((pos, idx) => (
                          <div key={idx} className="flex items-center gap-2 text-xs">
                            <span className="text-gray-700 truncate flex-1">
                              {(() => {
                                if (!pos.title || pos.title === event.title) {
                                  return pos.outcome || 'N/A'
                                }
                                const minLen = Math.min(pos.title.length, event.title.length)
                                let commonLen = 0
                                for (let i = 0; i < minLen; i++) {
                                  if (pos.title[i] === event.title[i]) commonLen++
                                  else break
                                }
                                if (commonLen > pos.title.length * 0.5) {
                                  const suffix = pos.title
                                    .slice(commonLen)
                                    .trim()
                                    .replace(/^[:\s-]+/, '')
                                  if (suffix) {
                                    return `${suffix} (${pos.outcome || 'N/A'})`
                                  }
                                }
                                return `${pos.title} (${pos.outcome || 'N/A'})`
                              })()}
                            </span>
                            <span className="text-gray-500">
                              {pos.size >= 1000 ? (pos.size / 1000).toFixed(1) + 'K' : Math.round(pos.size)}
                            </span>
                          </div>
                        ))}
                      <button
                        onClick={() => toggleTrader(group.traderId)}
                        className="w-full text-left text-[10px] text-amber-600 hover:text-amber-700 mt-1"
                      >
                        {isTraderExpanded
                          ? `收起 +${group.otherPositions.length}`
                          : `展开 +${group.otherPositions.length}`}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const unfinishedEvents = events
    .filter((event) => {
      const status = getEventStatus(event.enddate)
      return !status.isFinished
    })
    .filter((event) => {
      const allPositions = positionsByEvent.get(event.event_id) || []
      const eventPositions =
        displayMinScore > 0 ? allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore) : allPositions
      return eventPositions.length > 0
    })

  const finishedEvents = events
    .filter((event) => {
      const status = getEventStatus(event.enddate)
      return status.isFinished
    })
    .filter((event) => {
      const allPositions = positionsByEvent.get(event.event_id) || []
      const eventPositions =
        displayMinScore > 0 ? allPositions.filter((p) => (p.smart_score || 0) >= displayMinScore) : allPositions
      return eventPositions.length > 0
    })

  return (
    <div className="flex flex-col h-full">
      <div className="bg-white px-4 pt-3 pb-2 space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">监控</h1>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500">{countdown}s</span>
            <button
              onClick={() => refetch()}
              disabled={isLoading}
              className="p-2 text-gray-500 active:bg-gray-100 rounded-full"
            >
              <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={() => setShowConfig(!showConfig)}
              className={`p-2 rounded-full ${
                showConfig ? 'bg-blue-100 text-blue-600' : 'text-gray-500 active:bg-gray-100'
              }`}
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </div>

        {showConfig && (
          <div className="bg-gray-50 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-gray-600">联赛配置</span>
              {configDirty && (
                <button
                  onClick={() => saveConfigMutation.mutate()}
                  disabled={saveConfigMutation.isPending}
                  className="px-3 py-1 text-xs bg-blue-600 text-white rounded-lg active:bg-blue-700 disabled:opacity-50"
                >
                  {saveConfigMutation.isPending ? '保存...' : '保存'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {MARKETS.map((market) => {
                const config = localConfigs[market.id] || { enabled: false, minScore: 70 }
                return (
                  <button
                    key={market.id}
                    onClick={() => toggleMarket(market.id)}
                    className={`flex flex-col items-center gap-1 p-2 rounded-lg transition-all ${
                      config.enabled ? 'bg-primary-600 text-white' : 'bg-white text-gray-600 border border-gray-200'
                    }`}
                  >
                    <span className="text-lg">{market.emoji}</span>
                    <span className="text-[10px]">{market.name}</span>
                    {config.enabled && (
                      <select
                        value={config.minScore}
                        onChange={(e) => {
                          e.stopPropagation()
                          setMinScore(market.id, parseInt(e.target.value))
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-1 text-[10px] bg-white/20 border-0 rounded px-1 py-0.5 text-white w-full"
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

        <div className="flex items-center gap-3 text-sm">
          <label
            className={`flex items-center gap-2 cursor-pointer ${showFinished ? 'text-red-600' : 'text-gray-400'}`}
          >
            <input
              type="checkbox"
              checked={showFinished}
              onChange={(e) => setShowFinished(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300"
            />
            已结束
          </label>
          <select
            value={displayMinScore}
            onChange={(e) => setDisplayMinScore(parseInt(e.target.value))}
            className="text-xs border rounded px-2 py-1 bg-white"
          >
            {DISPLAY_SCORE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <span className="text-gray-400 ml-auto">{unfinishedEvents.length} 场</span>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-4 py-2">
        {enabledMarkets.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-gray-400">
            <p>请选择要监控的联赛</p>
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center h-40">
            <RefreshCw className="w-6 h-6 animate-spin text-primary-600" />
          </div>
        ) : unfinishedEvents.length === 0 && finishedEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-gray-400">
            <p>暂无比赛数据</p>
          </div>
        ) : (
          <div className="space-y-2">
            {unfinishedEvents.map((event) => renderEventCard(event))}
            {showFinished && finishedEvents.length > 0 && (
              <>
                {unfinishedEvents.length > 0 && (
                  <div className="flex items-center gap-2 py-2">
                    <div className="flex-1 h-px bg-red-300"></div>
                    <span className="text-xs text-red-500 font-medium">已结束</span>
                    <div className="flex-1 h-px bg-red-300"></div>
                  </div>
                )}
                {finishedEvents.map((event) => renderEventCard(event))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
