'use client'
import { useMemo, useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, ChevronRight, Zap, Clock } from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import { eventService } from '@/services/event-service'
import { MARKETS } from '@/config/markets'
import { getKeyTags } from '@/utils/formatters'
import { getSportColor } from '@/config/sports_filter'
import { useMobileEventsStore } from '@/stores/mobile-events-store'

interface SmartMoneySummary {
  event_id: string
  smart_count: number
  total_value: number
  total_size: number
  directions: string
}

// API 返回 UTC 时间，直接解析为 Date 对象
const parseTime = (timeStr: string) => {
  if (!timeStr) return new Date(NaN)
  const normalized = timeStr.replace(' ', 'T').replace(/Z$/, '') + 'Z'
  return new Date(normalized)
}
// 直接用当前时间比较
const getNow = () => new Date()

function getDefaultDateRange(): [string, string] {
  const now = getNow()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(
    2,
    '0'
  )}`
  const future = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  const futureDate = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-${String(
    future.getDate()
  ).padStart(2, '0')}`
  return [today, futureDate]
}

function formatEventTime(enddate: string): string {
  if (!enddate) return ''
  try {
    const eventTime = parseTime(enddate)
    if (isNaN(eventTime.getTime())) return ''
    const now = getNow()
    const diffMs = eventTime.getTime() - now.getTime()
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    if (diffHours < 0) return '进行中'
    if (diffHours < 1) return `${Math.floor(diffMs / 60000)}分钟后`
    if (diffHours < 24) return `${diffHours}小时后`
    return `${Math.floor(diffHours / 24)}天后`
  } catch {
    return ''
  }
}

// 格式化显示时间（enddate_display 已是北京时间，不加 Z）
function formatEventDate(enddate: string): string {
  if (!enddate) return ''
  try {
    const t = new Date(enddate.replace(' ', 'T'))
    if (isNaN(t.getTime())) return ''
    const m = String(t.getMonth() + 1).padStart(2, '0')
    const d = String(t.getDate()).padStart(2, '0')
    const h = String(t.getHours()).padStart(2, '0')
    const min = String(t.getMinutes()).padStart(2, '0')
    return `${m}-${d} ${h}:${min}`
  } catch {
    return ''
  }
}

export function MobileEventsList() {
  const { hideStarted, setHideStarted, onlyLive, setOnlyLive, selectedSport, setSelectedSport } = useMobileEventsStore()
  const [countdown, setCountdown] = useState(30)
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['events'],
    queryFn: () => eventService.getEvents(),
    staleTime: 30 * 1000, // 30秒内视为新鲜数据
    refetchInterval: 30 * 1000, // 每30秒自动刷新（从本地DB读取）
  })

  // 倒计时
  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 30 : prev - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  const { data: smartMoneyData } = useQuery({
    queryKey: ['smart-money-summary'],
    queryFn: async () => {
      const res = await fetch('/api/smart-money')
      const json = await res.json()
      return json.success ? (json.data as SmartMoneySummary[]) : []
    },
    staleTime: 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  })

  const smartMoneyMap = useMemo(() => {
    const map = new Map<string, SmartMoneySummary>()
    if (smartMoneyData) {
      for (const item of smartMoneyData) {
        map.set(item.event_id, item)
      }
    }
    return map
  }, [smartMoneyData])
  const handleSync = async () => {
    try {
      await eventService.syncEvents('endingSoon', 5000)
      await refetch()
      toast.success('同步成功')
    } catch {
      toast.error('同步失败')
    }
  }
  const handleRefresh = async () => {
    await refetch()
  }
  // 过滤
  const filteredEvents = useMemo(() => {
    if (!data?.events) return []
    let filtered = data.events
    const now = getNow()
    if (onlyLive) {
      filtered = filtered.filter((e: any) => {
        if (!e.enddate) return false
        const eventTime = parseTime(e.enddate)
        const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000)
        return eventTime <= now && eventTime > twoHoursAgo
      })
    } else if (hideStarted) {
      filtered = filtered.filter((e: any) => {
        if (!e.enddate) return false
        return parseTime(e.enddate) > now
      })
    }
    const [startDate, endDate] = getDefaultDateRange()
    filtered = filtered.filter((e: any) => {
      if (!e.enddate) return false
      const eventTime = parseTime(e.enddate)
      const eventDate = `${eventTime.getFullYear()}-${String(eventTime.getMonth() + 1).padStart(2, '0')}-${String(
        eventTime.getDate()
      ).padStart(2, '0')}`
      return eventDate >= startDate && eventDate <= endDate
    })
    if (selectedSport) {
      const marketConfig = MARKETS.find((m) => m.id === selectedSport)
      if (marketConfig) {
        filtered = filtered.filter((e: any) => e.tags && marketConfig.tags.some((tag: string) => e.tags.includes(tag)))
      }
    }
    filtered = filtered.filter((e: any) => e.volume >= 5000)
    return filtered.sort((a: any, b: any) => {
      if (!a.enddate) return 1
      if (!b.enddate) return -1
      return parseTime(a.enddate).getTime() - parseTime(b.enddate).getTime()
    })
  }, [data?.events, hideStarted, onlyLive, selectedSport])
  return (
    <div className="flex flex-col h-full">
      {/* 顶部固定区域 */}
      <div className="bg-white px-4 pt-3 pb-2 space-y-3">
        {/* 标题栏 */}
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">比赛</h1>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {countdown}s
            </span>
            <button
              onClick={handleRefresh}
              disabled={isFetching}
              className="p-2 text-gray-500 active:bg-gray-100 rounded-full"
            >
              <RefreshCw className={`w-5 h-5 ${isFetching ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={handleSync}
              disabled={isFetching}
              className="px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg active:bg-primary-700"
            >
              同步
            </button>
          </div>
        </div>
        {/* 市场筛选 */}
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 scrollbar-hide">
          <button
            onClick={() => setSelectedSport('')}
            className={`px-3 py-1 text-sm rounded-full whitespace-nowrap flex-shrink-0 ${
              selectedSport === '' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'
            }`}
          >
            全部
          </button>
          {MARKETS.map((m) => (
            <button
              key={m.id}
              onClick={() => setSelectedSport(m.id)}
              className={`px-3 py-1 text-sm rounded-full whitespace-nowrap flex-shrink-0 ${
                selectedSport === m.id ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'
              }`}
            >
              {m.emoji} {m.name}
            </button>
          ))}
        </div>
        {/* 过滤选项 */}
        <div className="flex items-center gap-3 text-sm">
          <label
            className={`flex items-center gap-2 cursor-pointer ${hideStarted ? 'text-gray-600' : 'text-gray-400'}`}
          >
            <input
              type="checkbox"
              checked={hideStarted}
              onChange={(e) => setHideStarted(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300"
            />
            Hide
          </label>
          <label className={`flex items-center gap-2 cursor-pointer ${onlyLive ? 'text-green-600' : 'text-gray-600'}`}>
            <input
              type="checkbox"
              checked={onlyLive}
              onChange={(e) => setOnlyLive(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300"
            />
            Live
          </label>
          <span className="text-gray-400 ml-auto">{filteredEvents.length} 场</span>
        </div>
      </div>
      {/* 列表区域 */}
      <div className="flex-1 overflow-auto px-4 py-2">
        {isLoading ? (
          <div className="flex items-center justify-center h-40">
            <RefreshCw className="w-6 h-6 animate-spin text-primary-600" />
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-gray-400">
            <p>暂无比赛</p>
            <button onClick={handleSync} className="mt-2 text-primary-600 text-sm">
              点击同步
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredEvents.map((event: any) => {
              const keyTag = getKeyTags(event.tags)[0]
              const smartMoney = smartMoneyMap.get(event.event_id)
              const parseUtc = (s: string) => new Date(s.replace(' ', 'T').replace(/Z$/, '') + 'Z')
              const eventTime = event.enddate ? parseUtc(event.enddate) : null
              const now = new Date()
              const isLive = eventTime && eventTime < now && eventTime > new Date(now.getTime() - 2 * 60 * 60 * 1000)
              return (
                <Link
                  key={event.event_id}
                  href={`/m/event/${event.event_id}`}
                  className="flex items-center gap-3 bg-white rounded-xl p-3 active:bg-gray-50 shadow-sm"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-sm font-medium text-gray-900 truncate flex-1">{event.title}</p>
                      {event.ai_recommended && (
                        <span className="flex-shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-gradient-to-r from-purple-100 to-pink-100 text-purple-700 rounded-full border border-purple-200">
                          <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                            <path d="M10 2a6 6 0 00-6 6v3.586l-.707.707A1 1 0 004 14h12a1 1 0 00.707-1.707L16 11.586V8a6 6 0 00-6-6zM10 18a3 3 0 01-3-3h6a3 3 0 01-3 3z" />
                          </svg>
                          AI 推荐
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isLive && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-red-100 text-red-700 rounded-full">
                          <span className="w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse"></span>
                          Live
                        </span>
                      )}
                      {keyTag && (
                        <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${getSportColor(keyTag)}`}>
                          {keyTag}
                        </span>
                      )}
                      {smartMoney && smartMoney.smart_count > 0 && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-amber-100 text-amber-700 rounded-full"
                          title={`聪明钱: ${smartMoney.smart_count}人, $${Math.round(smartMoney.total_value)}, 方向: ${
                            smartMoney.directions || '-'
                          }`}
                        >
                          <Zap className="w-3 h-3" />
                          {smartMoney.smart_count}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="text-xs text-gray-500">
                      {formatEventDate(event.enddate_display || event.enddate)}
                    </div>
                    <div className="text-xs font-medium text-primary-600">${Math.round(event.volume / 1000)}k</div>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
