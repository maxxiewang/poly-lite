'use client'

import { useState, useMemo, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { RefreshCw, Calendar, Radio, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { eventService } from '@/services/event-service'
import { EventCard } from './EventCard'
import { EventFilters } from './EventFilters'
import type { Event } from '@/types/event'
import { MARKETS } from '@/config/markets'

interface SmartMoneySummary {
  event_id: string
  smart_count: number
  total_value: number
  total_size: number
  directions: string
}

// 获取默认日期范围（基于用户本地时区）
// 默认查询：昨天、今天、明天（共3天）
function getDefaultDateRange(): [string, string] {
  const now = new Date()
  
  // 昨天
  const yesterday = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000)
  const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(
    yesterday.getDate()
  ).padStart(2, '0')}`
  
  // 明天
  const tomorrow = new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000)
  const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(
    tomorrow.getDate()
  ).padStart(2, '0')}`
  
  return [yesterdayStr, tomorrowStr]
}

export function EventsList() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  // 从 URL 读取筛选状态
  const selectedSport = searchParams.get('sport') || ''
  const minVolume = parseInt(searchParams.get('minVol') || '5000')
  const hideStartedEvents = searchParams.get('hide') !== 'false'
  const onlyLiveEvents = searchParams.get('live') === 'true'
  const fromParam = searchParams.get('from')
  const toParam = searchParams.get('to')
  const dateRange = useMemo<[string, string]>(() => {
    const defaultRange = getDefaultDateRange()
    return [fromParam || defaultRange[0], toParam || defaultRange[1]]
  }, [fromParam, toParam])

  // 更新 URL 参数
  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString())
      Object.entries(updates).forEach(([key, value]) => {
        if (value === null || value === '') {
          params.delete(key)
        } else {
          params.set(key, value)
        }
      })
      router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    },
    [searchParams, router, pathname]
  )

  // 筛选状态更新函数
  const setSelectedSport = (sport: string) => updateParams({ sport: sport || null })
  const setMinVolume = (vol: number) => updateParams({ minVol: vol === 10000 ? null : String(vol) })
  const setHideStartedEvents = (hide: boolean) => updateParams({ hide: hide ? null : 'false' })
  const setOnlyLiveEvents = (live: boolean) => updateParams({ live: live ? 'true' : null })
  const setDateRange = (range: [string, string]) => {
    const def = getDefaultDateRange()
    updateParams({
      from: range[0] === def[0] ? null : range[0],
      to: range[1] === def[1] ? null : range[1],
    })
  }

  // 获取赛事数据（从数据库查全部，前端做筛选）
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['events'],
    queryFn: () => eventService.getEvents(),
    staleTime: Infinity, // 纯缓存，只有手动刷新才会重新请求
  })

  // 获取聪明钱汇总数据
  const { data: smartMoneyData } = useQuery({
    queryKey: ['smart-money-summary'],
    queryFn: async () => {
      const res = await fetch('/api/smart-money')
      const json = await res.json()
      return json.success ? (json.data as SmartMoneySummary[]) : []
    },
    staleTime: 60 * 1000, // 1分钟缓存
    refetchInterval: 5 * 60 * 1000, // 每5分钟自动刷新
  })

  // 构建聪明钱数据映射
  const smartMoneyMap = useMemo(() => {
    const map = new Map<string, SmartMoneySummary>()
    if (smartMoneyData) {
      for (const item of smartMoneyData) {
        map.set(item.event_id, item)
      }
    }
    return map
  }, [smartMoneyData])

  // 同步赛事（调用网络API更新数据库）
  const handleSync = async () => {
    try {
      await eventService.syncEvents('endingSoon', minVolume)
      await refetch()
      toast.success('数据同步成功！')
    } catch (error) {
      console.error('同步失败:', error)
      toast.error('同步失败，请重试')
    }
  }

  // 雷达刷新状态
  const [isRadarRefreshing, setIsRadarRefreshing] = useState(false)

  // 手动触发 signals-refresh
  const handleRadarRefresh = async () => {
    setIsRadarRefreshing(true)
    try {
      const res = await fetch('/api/signals-refresh', { method: 'POST' })
      const data = await res.json()
      if (data.traders_total === 0) {
        toast.info(`无即将开赛的市场`)
      } else {
        toast.success(`雷达刷新完成: ${data.success}/${data.traders_total} 人`)
      }
    } catch (error) {
      console.error('雷达刷新失败:', error)
      toast.error('雷达刷新失败')
    } finally {
      setIsRadarRefreshing(false)
    }
  }

  // API 返回 UTC 时间，直接解析为 Date 对象（自动处理时区）
  const parseTime = (timeStr: string) => {
    if (!timeStr) return new Date(NaN)
    // 确保有 Z 后缀表示 UTC
    const normalized = timeStr.replace(' ', 'T').replace(/Z$/, '') + 'Z'
    return new Date(normalized)
  }
  // 直接用当前时间比较（Date 对象内部都是 UTC 时间戳）
  const getNow = () => new Date()
  // 过滤赛事
  const filteredEvents = useMemo(() => {
    if (!data?.events) return []
    let filtered = data.events
    // 过滤已开始的比赛
    if (hideStartedEvents) {
      const now = getNow()
      filtered = filtered.filter((e) => {
        if (!e.enddate) return false
        return parseTime(e.enddate) > now
      })
    }
    // 只显示Live比赛
    if (onlyLiveEvents) {
      const now = getNow()
      filtered = filtered.filter((e) => {
        if (!e.enddate) return false
        const eventTime = parseTime(e.enddate)
        const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000)
        return eventTime <= now && eventTime > twoHoursAgo
      })
    }
    // 按日期筛选
    if (dateRange) {
      const [startDate, endDate] = dateRange
      filtered = filtered.filter((e) => {
        if (!e.enddate) return false
        const eventTime = parseTime(e.enddate)
        const eventDate = `${eventTime.getFullYear()}-${String(eventTime.getMonth() + 1).padStart(2, '0')}-${String(
          eventTime.getDate()
        ).padStart(2, '0')}`
        return eventDate >= startDate && eventDate <= endDate
      })
    }
    // 按市场筛选
    if (selectedSport) {
      const marketConfig = MARKETS.find((m) => m.id === selectedSport)
      if (marketConfig) {
        filtered = filtered.filter((e) => e.tags && marketConfig.tags.some((tag) => e.tags.includes(tag)))
      }
    }
    // 按交易量筛选
    filtered = filtered.filter((e) => e.volume >= minVolume)
    // 按时间排序
    return filtered.sort((a, b) => {
      if (!a.enddate) return 1
      if (!b.enddate) return -1
      return parseTime(a.enddate).getTime() - parseTime(b.enddate).getTime()
    })
  }, [data?.events, hideStartedEvents, onlyLiveEvents, dateRange, selectedSport, minVolume])

  return (
    <div className="relative">
      {/* 左侧面板：筛选 - 使用 fixed 定位 */}
      <div className="hidden lg:block fixed top-[88px] w-64 z-10">
        <div className="bg-white rounded-xl shadow-md p-4 border border-gray-100">
          <EventFilters
            selectedSport={selectedSport}
            onSportChange={setSelectedSport}
            minVolume={minVolume}
            onMinVolumeChange={setMinVolume}
            hideStartedEvents={hideStartedEvents}
            onHideStartedEventsChange={setHideStartedEvents}
            dateRange={dateRange}
            onDateRangeChange={setDateRange}
          />
        </div>
      </div>
      {/* 移动端筛选 */}
      <div className="lg:hidden mb-4">
        <div className="bg-white rounded-xl shadow-md p-4 border border-gray-100">
          <EventFilters
            selectedSport={selectedSport}
            onSportChange={setSelectedSport}
            minVolume={minVolume}
            onMinVolumeChange={setMinVolume}
            hideStartedEvents={hideStartedEvents}
            onHideStartedEventsChange={setHideStartedEvents}
            dateRange={dateRange}
            onDateRangeChange={setDateRange}
          />
        </div>
      </div>
      {/* 主内容区 - 左侧留出筛选栏的空间 */}
      <div className="lg:ml-[272px] space-y-4">
        {/* 头部 */}
        <div className="bg-white rounded-xl shadow-md p-4 border border-gray-100 hover:shadow-sm transition-all duration-300">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h1 className="text-lg font-bold text-gray-900">
                Events <span className="text-sm font-normal text-gray-500">({filteredEvents.length})</span>
              </h1>
              <label className="flex items-center gap-1 cursor-pointer text-xs text-gray-500 mt-1">
                <input
                  type="checkbox"
                  checked={hideStartedEvents}
                  onChange={(e) => {
                    if (e.target.checked) {
                      // 勾选 Hide Started 时，同时取消 Only Live
                      updateParams({ hide: null, live: null })
                    } else {
                      updateParams({ hide: 'false' })
                    }
                  }}
                  className="w-3 h-3 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                />
                Hide Started
              </label>
              <label className="flex items-center gap-1 cursor-pointer text-xs text-gray-500 mt-1">
                <input
                  type="checkbox"
                  checked={onlyLiveEvents}
                  onChange={(e) => {
                    if (e.target.checked) {
                      // 勾选 Only Live 时，同时取消 Hide Started
                      updateParams({ live: 'true', hide: 'false' })
                    } else {
                      updateParams({ live: null })
                    }
                  }}
                  className="w-3 h-3 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                />
                Only Live
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleSync}
                disabled={isFetching}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-md hover:bg-primary-700 disabled:opacity-50 transition-all duration-300 shadow-sm hover:shadow"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
                Sync
              </button>
              <button
                onClick={handleRadarRefresh}
                disabled={isRadarRefreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-amber-600 text-white rounded-md hover:bg-amber-700 disabled:opacity-50 transition-all duration-300 shadow-sm hover:shadow"
              >
                <Radio className={`w-3.5 h-3.5 ${isRadarRefreshing ? 'animate-pulse' : ''}`} />
                Radar
              </button>
            </div>
          </div>
        </div>

        {/* 赛事列表 */}
        {isLoading ? (
          <div className="text-center py-12 bg-white rounded-xl shadow-md border border-gray-100">
            <RefreshCw className="w-8 h-8 animate-spin mx-auto text-primary-600" />
            <p className="mt-4 text-gray-600">加载中...</p>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-xl shadow-md border border-gray-100">
            <Calendar className="w-12 h-12 mx-auto text-gray-400" />
            <p className="mt-4 text-gray-600">暂无数据</p>
            <button
              onClick={handleSync}
              className="mt-4 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-all duration-300 shadow-sm"
            >
              立即同步
            </button>
          </div>
        ) : (
          <div className="grid gap-3">
            {filteredEvents.map((event) => (
              <EventCard key={event.event_id} event={event} smartMoney={smartMoneyMap.get(event.event_id)} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
