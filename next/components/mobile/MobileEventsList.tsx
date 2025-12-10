'use client'
import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import { eventService } from '@/services/event-service'
import { MARKETS } from '@/config/markets'

function getDefaultDateRange(): [string, string] {
  const now = new Date()
  const beijingOffset = 8 * 60 * 60 * 1000
  const beijingNow = new Date(now.getTime() + beijingOffset)
  const today = beijingNow.toISOString().split('T')[0]
  const future = new Date(beijingNow.getTime() + 7 * 24 * 60 * 60 * 1000)
  return [today, future.toISOString().split('T')[0]]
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
  // 过滤
  const filteredEvents = useMemo(() => {
    if (!data?.events) return []
    let filtered = data.events
    const now = Date.now()
    if (hideStarted) {
      filtered = filtered.filter((e: any) => {
        if (!e.enddate) return false
        const utcDate = new Date(e.enddate.replace(' ', 'T') + 'Z')
        return utcDate.getTime() > now
      })
    }
    // 日期范围：今天到7天后
    const [startDate, endDate] = getDefaultDateRange()
    filtered = filtered.filter((e: any) => {
      if (!e.enddate) return false
      const utcDate = new Date(e.enddate.replace(' ', 'T') + 'Z')
      const beijingTime = new Date(utcDate.getTime() + 8 * 60 * 60 * 1000)
      const eventDate = beijingTime.toISOString().split('T')[0]
      return eventDate >= startDate && eventDate <= endDate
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
  // 格式化时间
  const formatTime = (enddate: string) => {
    if (!enddate) return ''
    const utcDate = new Date(enddate.replace(' ', 'T') + 'Z')
    const beijingTime = new Date(utcDate.getTime() + 8 * 60 * 60 * 1000)
    const now = new Date()
    const diffMs = utcDate.getTime() - now.getTime()
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    if (diffHours < 0) return '进行中'
    if (diffHours < 1) return `${Math.floor(diffMs / 60000)}分钟后`
    if (diffHours < 24) return `${diffHours}小时后`
    return beijingTime.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
  }
  return (
    <div className="p-3 space-y-3">
      {/* 头部 */}
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">比赛列表</h1>
        <button
          onClick={handleSync}
          disabled={isFetching}
          className="flex items-center gap-1 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg"
        >
          <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
          同步
        </button>
      </div>
      {/* 筛选 */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-3 px-3">
        <button
          onClick={() => setSelectedSport('')}
          className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap ${
            selectedSport === '' ? 'bg-primary-600 text-white' : 'bg-white text-gray-600'
          }`}
        >
          全部
        </button>
        {MARKETS.map((m) => (
          <button
            key={m.id}
            onClick={() => setSelectedSport(m.id)}
            className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap ${
              selectedSport === m.id ? 'bg-primary-600 text-white' : 'bg-white text-gray-600'
            }`}
          >
            {m.emoji} {m.name}
          </button>
        ))}
      </div>
      {/* 隐藏已开始 */}
      <label className="flex items-center gap-2 text-sm text-gray-600">
        <input
          type="checkbox"
          checked={hideStarted}
          onChange={(e) => setHideStarted(e.target.checked)}
          className="w-4 h-4 rounded"
        />
        隐藏已开始
      </label>
      {/* 列表 */}
      {isLoading ? (
        <div className="text-center py-8">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-600" />
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="text-center py-8 text-gray-500">暂无比赛</div>
      ) : (
        <div className="space-y-2">
          {filteredEvents.map((event: any) => (
            <Link
              key={event.event_id}
              href={`/m/event/${event.event_id}`}
              className="block bg-white rounded-lg p-3 active:bg-gray-50"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900 truncate">{event.title}</p>
                  <div className="flex items-center gap-2 mt-1 text-xs text-gray-500">
                    <span className="text-orange-600 font-medium">{formatTime(event.enddate)}</span>
                    <span>${Math.round(event.volume / 1000)}k</span>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-400 flex-shrink-0" />
              </div>
            </Link>
          ))}
        </div>
      )}
      <p className="text-center text-xs text-gray-400 pt-2">{filteredEvents.length} 场比赛</p>
    </div>
  )
}
