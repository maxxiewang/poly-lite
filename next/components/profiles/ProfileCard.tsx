'use client'

import { useRouter } from 'next/navigation'
import { getMarketColor } from '@/config/markets'

interface Profile {
  trader_id: string
  market: string
  trader_name?: string
  smart_score: number
  smart_level: string
  smart_label: string
  recent_pf: number
  market_win_rate: number
  market_invested: number
  market_gain: number
  market_positions_count: number
  heavy_trades_count: number
  arbitrage_level?: string
  arbitrage_score?: number
  remark?: string
}

interface ProfileCardProps {
  profile: Profile
  index: number
}

export function ProfileCard({ profile, index }: ProfileCardProps) {
  const router = useRouter()

  const getLevelColor = (level: string) => {
    switch (level) {
      case 'ELITE':
        return 'bg-red-100 text-red-800'
      case 'SHARP':
        return 'bg-blue-100 text-blue-800'
      case 'SKILLED':
        return 'bg-green-100 text-green-800'
      case 'AVERAGE':
        return 'bg-yellow-100 text-yellow-800'
      case 'WEAK':
        return 'bg-orange-100 text-orange-800'
      default:
        return 'bg-gray-100 text-gray-800'
    }
  }

  const getScoreColor = (score: number) => {
    if (score >= 70) return 'text-red-600' // ELITE
    if (score >= 55) return 'text-blue-600' // SHARP
    if (score >= 40) return 'text-green-600' // SKILLED
    if (score >= 25) return 'text-yellow-600' // AVERAGE
    if (score >= 10) return 'text-orange-500' // WEAK
    return 'text-gray-400' // INVALID
  }

  const getMarketStyle = (market: string) => getMarketColor(market)

  return (
    <div
      onClick={() => router.push(`/profiles/${profile.trader_id}`)}
      className="border border-gray-200 rounded-md p-3 hover:shadow-sm transition-shadow cursor-pointer"
    >
      <div className="flex items-center justify-between">
        <div className="w-8 text-center flex-shrink-0">
          <span className="text-sm font-medium text-gray-900">{index}</span>
        </div>
        <div className="flex-1 min-w-0 ml-2">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-sm font-medium text-gray-900 truncate">{profile.trader_name || '匿名用户'}</span>
            <span className={`px-1.5 py-0.5 text-xs font-medium rounded ${getMarketStyle(profile.market)}`}>
              {profile.market}
            </span>
            <span className={`px-2 py-0.5 text-xs font-medium rounded ${getLevelColor(profile.smart_level)}`}>
              {profile.smart_label}
            </span>
            {profile.remark && (
              <span className="text-sm font-bold text-red-600" title={profile.remark}>
                {profile.remark}
              </span>
            )}
          </div>
          <p className="font-mono text-xs text-gray-400 truncate">
            {profile.trader_id.substring(0, 8)}...{profile.trader_id.substring(profile.trader_id.length - 6)}
          </p>
        </div>

        {/* 中间：关键指标 */}
        <div className="hidden md:flex items-center gap-6 text-xs mx-4">
          <div className="text-center">
            <p className="text-gray-400">PF</p>
            <p className="font-medium text-gray-900">{profile.recent_pf?.toFixed(2) || 0}</p>
          </div>
          <div className="text-center">
            <p className="text-gray-400">胜率</p>
            <p className="font-medium text-gray-900">{profile.market_win_rate?.toFixed(1) || 0}%</p>
          </div>
          <div className="text-center">
            <p className="text-gray-400">投入</p>
            <p className="font-medium text-gray-900">${Math.round(profile.market_invested / 1000)}K</p>
          </div>
          <div className="text-center">
            <p className="text-gray-400">盈亏</p>
            <p className={`font-medium ${profile.market_gain >= 0 ? 'text-green-600' : 'text-red-600'}`}>
              {profile.market_gain >= 0 ? '+' : ''}
              {Math.round(profile.market_gain / 1000)}K
            </p>
          </div>
          <div className="text-center">
            <p className="text-gray-400">持仓</p>
            <p className="font-medium text-gray-900">{profile.market_positions_count}</p>
          </div>
        </div>

        {/* 右侧：分数 */}
        <div className="text-right ml-4">
          <span className={`text-2xl font-bold ${getScoreColor(profile.smart_score)}`}>
            {profile.smart_score.toFixed(1)}
          </span>
          <span className="text-xs text-gray-400 ml-1">/ 100</span>
        </div>
      </div>
    </div>
  )
}
