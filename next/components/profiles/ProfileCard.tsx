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
  last_event_time?: string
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
    <div className="border border-gray-200 rounded-md p-3 hover:shadow-sm transition-shadow">
      <div className="flex items-center justify-between">
        <div className="w-8 text-center flex-shrink-0">
          <span className="text-sm font-medium text-gray-900">{index}</span>
        </div>
        <div className="flex-1 min-w-0 ml-2">
          <div className="flex items-center gap-2 mb-1">
            <span
              onClick={() => router.push(`/profiles/${profile.trader_id}`)}
              className="text-sm font-medium text-gray-900 truncate cursor-pointer hover:text-primary-600"
            >
              {profile.trader_name || '匿名用户'}
            </span>
            <a
              href={`https://polymarket.com/profile/${profile.trader_id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block w-4 h-4 rounded overflow-hidden hover:opacity-80 transition-opacity flex-shrink-0"
              title="在 Polymarket 查看"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/polymarket.jpeg" alt="Polymarket" className="w-full h-full object-cover" />
            </a>
            <a
              href={`https://polymarketanalytics.com/traders/${profile.trader_id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block w-4 h-4 rounded overflow-hidden hover:opacity-80 transition-opacity flex-shrink-0"
              title="在 Polymarket Analytics 查看"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/polymarket-anaytics.png" alt="Analytics" className="w-full h-full object-cover" />
            </a>
            <span className={`px-1.5 py-0.5 text-xs font-medium rounded ${getMarketStyle(profile.market)}`}>
              {profile.market}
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
              {Math.abs(profile.market_gain) >= 1000
                ? `${Math.round(profile.market_gain / 1000)}K`
                : `$${Math.round(profile.market_gain)}`}
            </p>
          </div>
          <div className="text-center">
            <p className="text-gray-400">持仓</p>
            <p className="font-medium text-gray-900">{profile.market_positions_count}</p>
          </div>
          <div className="text-center">
            <p className="text-gray-400">活跃</p>
            <p
              className={`font-medium ${(() => {
                if (!profile.last_event_time) return 'text-gray-400'
                const days = Math.floor(
                  (Date.now() - new Date(profile.last_event_time).getTime()) / (1000 * 60 * 60 * 24)
                )
                if (days <= 7) return 'text-green-600'
                if (days <= 30) return 'text-yellow-600'
                return 'text-red-600'
              })()}`}
            >
              {profile.last_event_time
                ? `${Math.floor((Date.now() - new Date(profile.last_event_time).getTime()) / (1000 * 60 * 60 * 24))}天`
                : '-'}
            </p>
          </div>
        </div>

        {/* 右侧：分数 */}
        <div
          onClick={() => window.open(`/profiles/${profile.trader_id}`, '_blank')}
          className="text-right ml-4 cursor-pointer hover:opacity-70"
        >
          <span className={`text-2xl font-bold ${getScoreColor(profile.smart_score)}`}>
            {profile.smart_score.toFixed(1)}
          </span>
        </div>
      </div>
    </div>
  )
}
