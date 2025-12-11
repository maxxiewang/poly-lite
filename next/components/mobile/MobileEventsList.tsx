'use client'
import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import { eventService } from '@/services/event-service'
import { MARKETS, identifyMarket, getMarketConfig } from '@/config/markets'

function getDefaultDateRange(): [string, string] {
  const now = new Date()
  const beijingOffset = 8 * 60 * 60 * 1000
  const beijingNow = new Date(now.getTime() + beijingOffset)
  const today = beijingNow.toISOString().split('T')[0]
  const future = new Date(beijingNow.getTime() + 7 * 24 * 60 * 60 * 1000)
  return [today, future.toISOString().split('T')[0]]
}

function formatEventTime(enddate: string): string {
  if (!enddate) return ''
  try {
    const utcDate = new Date(enddate.replace(' ', 'T') + 'Z')
    if (isNaN(utcDate.getTime())) return ''
    const now = new Date()
    const diffMs = utcDate.getTime() - now.getTime()
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    if (diffHours < 0) return '进行中'
    if (diffHours < 1) return `${Math.floor(diffMs / 60000)}分钟后`
    if (diffHours < 24) return `${diffHours}小时后`
    return `${Math.floor(diffHours / 24)}天后`
  } catch {
    return ''
  }
}

function formatEventDate(enddate: string): string {
  if (!enddate) return ''
  try {
    // 统一处理：先替换空格为T，再加Z表示UTC
    const utcDate = new Date(enddate.replace(' ', 'T') + 'Z')
    if (isNaN(utcDate.getTime())) return ''
    // 使用 toLocaleString 的 timeZone 参数转换为北京时间（与PC版一致）
    const localDate = new Date(utcDate.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
    const month = String(localDate.getMonth() + 1).padStart(2, '0')
    const day = String(localDate.getDate()).padStart(2, '0')
    const hour = String(localDate.getHours()).padStart(2, '0')
    const minute = String(localDate.getMinutes()).padStart(2, '0')
    return `${month}-${day} ${hour}:${minute}`
  } catch {
    return ''
  }
}

export function MobileEventsList() {
  const [selectedSport, setSelectedSport] = useState('')
  const [hideStarted, setHideStarted] = useState(true)
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['events'],
    queryFn: () => eventService.getEvents(),
    staleTime: Infinity,
  })
  const handleSync = async () => {
    try {
      await eventService.syncEvents('endingSoon', 10000)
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
    const now = Date.now()
    if (hideStarted) {
      filtered = filtered.filter((e: any) => {
        if (!e.enddate) return false
        try {
          const utcDate = new Date(e.enddate.replace(' ', 'T') + 'Z')
          if (isNaN(utcDate.getTime())) return false
          return utcDate.getTime() > now
        } catch {
          return false
        }
      })
    }
    // 日期范围：今天到7天后
    const [startDate, endDate] = getDefaultDateRange()
    filtered = filtered.filter((e: any) => {
      if (!e.enddate) return false
      try {
        const utcDate = new Date(e.enddate.replace(' ', 'T') + 'Z')
        if (isNaN(utcDate.getTime())) return false
        const beijingTime = new Date(utcDate.getTime() + 8 * 60 * 60 * 1000)
        const eventDate = beijingTime.toISOString().split('T')[0]
        return eventDate >= startDate && eventDate <= endDate
      } catch {
        return false
      }
    })
    // 市场筛选
    if (selectedSport) {
      const marketConfig = MARKETS.find((m) => m.id === selectedSport)
      if (marketConfig) {
        filtered = filtered.filter((e: any) => e.tags && marketConfig.tags.some((tag: string) => e.tags.includes(tag)))
      }
    }
    // 交易量 > 10000
    filtered = filtered.filter((e: any) => e.volume >= 10000)
    // 按时间排序
    return filtered.sort((a: any, b: any) => {
      if (!a.enddate) return 1
      if (!b.enddate) return -1
      return new Date(a.enddate + 'Z').getTime() - new Date(b.enddate + 'Z').getTime()
    })
  }, [data?.events, hideStarted, selectedSport])
  return (
    <div className="flex flex-col h-full">
      {/* 顶部固定区域 */}
      <div className="bg-white px-4 pt-3 pb-2 space-y-3">
        {/* 标题栏 */}
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">比赛</h1>
          <div className="flex items-center gap-2">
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
        <div className="flex items-center justify-between text-sm">
          <label className="flex items-center gap-2 text-gray-600">
            <input
              type="checkbox"
              checked={hideStarted}
              onChange={(e) => setHideStarted(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300"
            />
            隐藏已开始
          </label>
          <span className="text-gray-400">{filteredEvents.length} 场</span>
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
              const marketId = identifyMarket(event.tags)
              const marketConfig = getMarketConfig(marketId)
              return (
                <Link
                  key={event.event_id}
                  href={`/m/event/${event.event_id}`}
                  className="flex items-center gap-3 bg-white rounded-xl p-3 active:bg-gray-50 shadow-sm"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      {marketConfig && (
                        <span
                          className={`px-1.5 py-0.5 text-xs font-medium rounded flex-shrink-0 ${marketConfig.color}`}
                        >
                          {marketConfig.id}
                        </span>
                      )}
                      <p className="text-sm font-medium text-gray-900 truncate">{event.title}</p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="text-xs text-gray-500">{formatEventDate(event.enddate)}</div>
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
