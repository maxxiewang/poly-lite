'use client'
import { useState, useEffect, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, Clock } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { formatNumber } from '@/utils/formatters'
import { identifyMarket, MARKETS } from '@/config/markets'

interface Position {
  trader_id: string
  trader_name?: string
  smart_score: number
  smart_level: string
  market: string
  question: string
  invested_usd: number
  confidence_ratio: number | null
}
interface Signal {
  event_id: string
  event_title: string
  event_time: string
  tags: string
  positions: Position[]
}

// 接口返回的是北京时间字符串，直接解析
const parseTime = (timeStr: string) => new Date(timeStr.replace(' ', 'T'))
// 获取当前北京时间（构造一个与 parseTime 结果可比较的 Date）
const getNow = () => {
  const now = new Date()
  const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  return new Date(
    beijing.getFullYear(),
    beijing.getMonth(),
    beijing.getDate(),
    beijing.getHours(),
    beijing.getMinutes(),
    beijing.getSeconds()
  )
}

export function MobileSignalsList() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  // 从 URL 读取初始状态
  const [minScore, setMinScore] = useState(() => {
    const v = searchParams.get('score')
    return v ? parseInt(v, 10) : 60
  })
  const [market, setMarket] = useState(() => searchParams.get('market') || '')
  const [hideEnded, setHideEnded] = useState(() => searchParams.get('hideEnded') !== 'false')
  const [onlyExpert, setOnlyExpert] = useState(() => searchParams.get('onlyExpert') !== 'false')
  const [onlyToday, setOnlyToday] = useState(() => searchParams.get('onlyToday') !== 'false')

  // 更新 URL 参数
  const updateURL = useCallback(
    (newParams: Record<string, string | boolean | number>) => {
      const params = new URLSearchParams(searchParams.toString())
      Object.entries(newParams).forEach(([key, value]) => {
        if (value === '' || value === true || (key === 'score' && value === 60)) {
          params.delete(key)
        } else {
          params.set(key, String(value))
        }
      })
      const query = params.toString()
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    },
    [searchParams, router, pathname]
  )

  // 包装 setState 函数以同步更新 URL
  const handleSetMinScore = (v: number) => {
    setMinScore(v)
    updateURL({ score: v, market, hideEnded, onlyExpert, onlyToday })
  }
  const handleSetMarket = (v: string) => {
    setMarket(v)
    updateURL({ score: minScore, market: v, hideEnded, onlyExpert, onlyToday })
  }
  const handleSetHideEnded = (v: boolean) => {
    setHideEnded(v)
    updateURL({ score: minScore, market, hideEnded: v, onlyExpert, onlyToday })
  }
  const handleSetOnlyExpert = (v: boolean) => {
    setOnlyExpert(v)
    updateURL({ score: minScore, market, hideEnded, onlyExpert: v, onlyToday })
  }
  const handleSetOnlyToday = (v: boolean) => {
    setOnlyToday(v)
    updateURL({ score: minScore, market, hideEnded, onlyExpert, onlyToday: v })
  }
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
  const signals: Signal[] = data?.signals || []
  // 判断是否已结束（开始时间 + 3小时 < 当前北京时间）
  const isEnded = (timeStr: string) => {
    if (!timeStr) return false
    try {
      const startTime = parseTime(timeStr)
      const endTime = new Date(startTime.getTime() + 3 * 60 * 60 * 1000)
      return getNow() > endTime
    } catch {
      return false
    }
  }
  // 格式化时间
  const formatTime = (timeStr: string) => {
    if (!timeStr) return ''
    try {
      const startTime = parseTime(timeStr)
      const now = getNow()
      const diffMs = startTime.getTime() - now.getTime()
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
      const endTime = new Date(startTime.getTime() + 3 * 60 * 60 * 1000)
      if (now > endTime) return '已结束'
      if (diffMs < 0) return '进行中'
      if (diffHours < 1) return `${Math.floor(diffMs / 60000)}分钟后`
      if (diffHours < 24) return `${diffHours}小时后`
      return startTime.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
    } catch {
      return timeStr
    }
  }
  // 判断比赛是否是明天及以后（与PC版一致）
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
  // 过滤
  let filteredSignals = signals
  if (hideEnded) filteredSignals = filteredSignals.filter((s) => !isEnded(s.event_time))
  if (onlyToday) filteredSignals = filteredSignals.filter((s) => !isFutureEvent(s.event_time))
  // 等级颜色
  const getLevelColor = (level: string) => {
    switch (level) {
      case 'ELITE':
        return 'bg-red-100 text-red-700'
      case 'SHARP':
        return 'bg-blue-100 text-blue-700'
      case 'SKILLED':
        return 'bg-green-100 text-green-700'
      default:
        return 'bg-gray-100 text-gray-700'
    }
  }
  // 获取方向
  const getDirection = (question: string) => {
    const match = question?.match(/Will (.+?) win/i)
    return match ? match[1] : question
  }
  // 获取比赛市场
  const getEventMarket = (tags: string) => {
    const m = identifyMarket(tags)
    return m === 'Other' ? null : m
  }
  // 置信度颜色
  const getConfidenceColor = (ratio: number | null) => {
    if (ratio === null) return 'text-gray-400'
    if (ratio >= 2) return 'text-red-600 font-medium'
    if (ratio >= 0.7) return 'text-gray-700'
    return 'text-gray-400'
  }
  return (
    <div className="p-3 space-y-3">
      {/* 头部 */}
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">持仓雷达</h1>
        <button
          onClick={() => refetch()}
          disabled={isLoading}
          className="flex items-center gap-1 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>
      {/* 筛选 */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-3 px-3">
        {[50, 60, 70].map((score) => (
          <button
            key={score}
            onClick={() => handleSetMinScore(score)}
            className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap flex-shrink-0 ${
              minScore === score ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            {score}+
          </button>
        ))}
        <button
          onClick={() => handleSetOnlyExpert(!onlyExpert)}
          className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap flex-shrink-0 ${
            onlyExpert ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'
          }`}
        >
          仅本领域
        </button>
        <button
          onClick={() => handleSetHideEnded(!hideEnded)}
          className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap flex-shrink-0 ${
            hideEnded ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-700'
          }`}
        >
          隐藏已结束
        </button>
        <button
          onClick={() => handleSetOnlyToday(!onlyToday)}
          className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap flex-shrink-0 ${
            onlyToday ? 'bg-orange-600 text-white' : 'bg-gray-100 text-gray-700'
          }`}
        >
          仅看今天
        </button>
      </div>
      {/* 市场筛选 */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-3 px-3">
        <button
          onClick={() => handleSetMarket('')}
          className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap ${
            market === '' ? 'bg-primary-600 text-white' : 'bg-white text-gray-600'
          }`}
        >
          全部
        </button>
        {MARKETS.map((m) => (
          <button
            key={m.id}
            onClick={() => handleSetMarket(m.id)}
            className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap ${
              market === m.id ? 'bg-primary-600 text-white' : 'bg-white text-gray-600'
            }`}
          >
            {m.emoji} {m.name}
          </button>
        ))}
      </div>
      {/* 列表 */}
      {isLoading ? (
        <div className="text-center py-8">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-600" />
        </div>
      ) : filteredSignals.length === 0 ? (
        <div className="text-center py-8 text-gray-500">暂无信号</div>
      ) : (
        <div className="space-y-3">
          {filteredSignals.map((signal) => {
            const eventMarket = getEventMarket(signal.tags)
            // 根据“仅本领域”筛选
            const filteredPositions =
              onlyExpert && eventMarket ? signal.positions.filter((p) => p.market === eventMarket) : signal.positions
            if (filteredPositions.length === 0) return null
            return (
              <div key={signal.event_id} className="bg-white rounded-lg overflow-hidden">
                {/* 比赛标题 */}
                <Link
                  href={`/m/event/${signal.event_id}`}
                  className="block px-3 py-2 bg-gray-50 border-b active:bg-gray-100"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {eventMarket && (
                        <span className="px-2 py-0.5 bg-primary-600 text-white text-xs font-bold rounded">
                          {eventMarket}
                        </span>
                      )}
                      <span className="text-sm font-medium text-gray-900 truncate">{signal.event_title}</span>
                    </div>
                    <div className="flex items-center gap-1 text-xs text-orange-600 flex-shrink-0">
                      <Clock className="w-3 h-3" />
                      {formatTime(signal.event_time)}
                    </div>
                  </div>
                </Link>
                {/* 持仓 */}
                <div className="divide-y divide-gray-100">
                  {filteredPositions.map((pos, idx) => (
                    <Link
                      key={idx}
                      href={`/m/profiles/${pos.trader_id}`}
                      className="flex items-center gap-2 px-3 py-2 active:bg-gray-50"
                    >
                      <span className={`px-1.5 py-0.5 text-xs font-bold rounded ${getLevelColor(pos.smart_level)}`}>
                        {pos.smart_score.toFixed(0)}
                      </span>
                      <span className="text-sm text-gray-900">
                        {(() => {
                          const name = pos.trader_name || pos.trader_id
                          return name.startsWith('0x')
                            ? `${name.slice(0, 6)}...${name.slice(-4)}`
                            : name
                        })()}
                      </span>
                      <span className="text-xs text-gray-600 flex-1 text-right">{getDirection(pos.question)}</span>
                      <span className="text-sm font-medium text-gray-900">${formatNumber(pos.invested_usd)}</span>
                      <span className={`text-xs w-8 text-right ${getConfidenceColor(pos.confidence_ratio)}`}>
                        {pos.confidence_ratio ? `${pos.confidence_ratio.toFixed(1)}x` : '--'}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <p className="text-center text-xs text-gray-400 pt-2">{filteredSignals.length} 场比赛</p>
    </div>
  )
}
