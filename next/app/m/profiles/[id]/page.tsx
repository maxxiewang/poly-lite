'use client'
import { useParams, useRouter } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { formatNumber } from '@/utils/formatters'

interface MarketProfile {
  market: string
  smart_score: number
  smart_level: string
  smart_label: string
  market_win_rate: number
  market_invested: number
  market_gain: number
  market_positions_count: number
}
interface ProfileData {
  trader_id: string
  trader_name?: string
  markets: MarketProfile[]
}

export default function MobileProfileDetailPage() {
  const params = useParams()
  const router = useRouter()
  const traderId = params.id as string
  const { data, isLoading } = useQuery({
    queryKey: ['profile', traderId],
    queryFn: async () => {
      const res = await fetch(`/api/profiles/${traderId}`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })
  const profile: ProfileData | null = data?.profile || null
  // 等级颜色
  const getLevelColor = (level: string) => {
    switch (level) {
      case 'ELITE':
        return 'text-red-600 bg-red-50'
      case 'SHARP':
        return 'text-blue-600 bg-blue-50'
      case 'SKILLED':
        return 'text-green-600 bg-green-50'
      default:
        return 'text-gray-600 bg-gray-50'
    }
  }
  return (
    <div className="p-3 space-y-3">
      {/* 头部 */}
      <div className="flex items-center gap-3">
        <button onClick={() => router.back()} className="p-2 -ml-2">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-bold truncate">{profile?.trader_name || traderId.slice(0, 12) + '...'}</h1>
      </div>
      {isLoading ? (
        <div className="text-center py-8">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-600" />
        </div>
      ) : !profile ? (
        <div className="text-center py-8 text-gray-500">用户不存在</div>
      ) : (
        <>
          {/* ID */}
          <div className="bg-white rounded-lg p-3">
            <p className="text-xs text-gray-500 break-all">{traderId}</p>
          </div>
          {/* 市场画像 */}
          <div className="space-y-2">
            {profile.markets.map((m) => (
              <div key={m.market} className="bg-white rounded-lg p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-medium">{m.market}</span>
                  <span className={`px-2 py-0.5 text-sm font-bold rounded ${getLevelColor(m.smart_level)}`}>
                    {m.smart_score.toFixed(0)} {m.smart_level}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mb-2">{m.smart_label}</p>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <span className="text-gray-500">胜率</span>
                    <span className="ml-2 font-medium">{m.market_win_rate.toFixed(1)}%</span>
                  </div>
                  <div>
                    <span className="text-gray-500">盈亏</span>
                    <span className={`ml-2 font-medium ${m.market_gain >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                      {m.market_gain >= 0 ? '+' : ''}${formatNumber(m.market_gain)}
                    </span>
                  </div>
                  <div>
                    <span className="text-gray-500">投入</span>
                    <span className="ml-2 font-medium">${formatNumber(m.market_invested)}</span>
                  </div>
                  <div>
                    <span className="text-gray-500">持仓</span>
                    <span className="ml-2 font-medium">{m.market_positions_count}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
