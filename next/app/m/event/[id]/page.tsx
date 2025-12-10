'use client'
import { useParams, useRouter } from 'next/navigation'
import { useQuery, useMutation } from '@tanstack/react-query'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { formatNumber } from '@/utils/formatters'

interface Position {
  trader_id: string
  trader_name?: string
  question: string
  current_value: number
  invested_usd: number
  unrealized_gain_usd: number
}

export default function MobileEventDetailPage() {
  const params = useParams()
  const router = useRouter()
  const eventId = params.id as string
  // 获取比赛详情
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['event', eventId],
    queryFn: async () => {
      const res = await fetch(`/api/events/${eventId}`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })
  // 同步持仓
  const syncMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/events/${eventId}/sync-positions`, { method: 'POST' })
      if (!res.ok) throw new Error('同步失败')
      return res.json()
    },
    onSuccess: () => {
      toast.success('同步成功')
      refetch()
    },
    onError: () => toast.error('同步失败'),
  })
  const event = data?.event
  const positions: Position[] = data?.positions || []
  // 格式化时间
  const formatTime = (enddate: string) => {
    if (!enddate) return ''
    const utcDate = new Date(enddate.replace(' ', 'T') + 'Z')
    return utcDate.toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  return (
    <div className="p-3 space-y-3">
      {/* 头部 */}
      <div className="flex items-center gap-3">
        <button onClick={() => router.back()} className="p-2 -ml-2">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-bold truncate flex-1">{event?.title || '加载中...'}</h1>
        <button
          onClick={() => syncMutation.mutate()}
          disabled={syncMutation.isPending}
          className="flex items-center gap-1 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg"
        >
          <RefreshCw className={`w-4 h-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
          同步
        </button>
      </div>
      {isLoading ? (
        <div className="text-center py-8">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-600" />
        </div>
      ) : !event ? (
        <div className="text-center py-8 text-gray-500">比赛不存在</div>
      ) : (
        <>
          {/* 比赛信息 */}
          <div className="bg-white rounded-lg p-3">
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <span className="text-orange-600 font-medium">{formatTime(event.enddate)}</span>
              <span>${formatNumber(event.volume)}</span>
            </div>
          </div>
          {/* 持仓列表 */}
          <div className="bg-white rounded-lg overflow-hidden">
            <div className="px-3 py-2 bg-gray-50 border-b text-sm font-medium">TOP 持仓 ({positions.length})</div>
            {positions.length === 0 ? (
              <div className="p-4 text-center text-gray-500 text-sm">暂无持仓数据，点击同步获取</div>
            ) : (
              <div className="divide-y divide-gray-100">
                {positions.map((pos, idx) => (
                  <Link
                    key={idx}
                    href={`/m/profiles/${pos.trader_id}`}
                    className="flex items-center gap-2 px-3 py-2 active:bg-gray-50"
                  >
                    <span className="text-xs text-gray-400 w-5">{idx + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">
                        {pos.trader_name || pos.trader_id.slice(0, 10)}
                      </p>
                      <p className="text-xs text-gray-500 truncate">{pos.question}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-medium">${formatNumber(pos.current_value)}</p>
                      <p className={`text-xs ${pos.unrealized_gain_usd >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        {pos.unrealized_gain_usd >= 0 ? '+' : ''}${formatNumber(pos.unrealized_gain_usd)}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
