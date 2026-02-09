'use client'
import { useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { RefreshCw, ChevronRight, Users } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { MARKETS } from '@/config/markets'

interface Profile {
  trader_id: string
  market: string
  trader_name?: string
  smart_score: number
  smart_level: string
  smart_label: string
  market_win_rate: number
  market_gain: number
}

export function MobileProfilesList() {
  const [market, setMarket] = useState('')
  const [minScore, setMinScore] = useState(60)
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['profiles', minScore, market],
    queryFn: async () => {
      const params = new URLSearchParams({
        minScore: minScore.toString(),
        orderBy: 'smart_score',
        limit: '50',
      })
      if (market) params.append('market', market)
      const res = await fetch(`/api/profiles?${params}`)
      if (!res.ok) throw new Error('获取失败')
      return res.json()
    },
  })
  const profiles: Profile[] = data?.profiles || []
  // 批量采集
  const refreshMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/profiles/refresh', { method: 'POST' })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || '采集失败')
      }
      return res.json()
    },
    onSuccess: (data) => {
      toast.success(`采集完成: 成功 ${data.success}, 跳过 ${data.skipped}`)
      refetch()
    },
    onError: (err: Error) => toast.error(err.message),
  })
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
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">用户画像</h1>
        <div className="flex items-center gap-2">
          <button
            onClick={() => refetch()}
            disabled={isLoading}
            className="p-2 text-gray-500 active:bg-gray-100 rounded-full"
          >
            <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending}
            className="flex items-center gap-1 px-3 py-1.5 text-sm bg-primary-600 text-white rounded-lg active:bg-primary-700"
          >
            {refreshMutation.isPending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
            批量采集
          </button>
        </div>
      </div>
      {/* 筛选 */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-3 px-3">
        <button
          onClick={() => setMarket('')}
          className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap ${
            market === '' ? 'bg-primary-600 text-white' : 'bg-white text-gray-600'
          }`}
        >
          全部
        </button>
        {MARKETS.map((m) => (
          <button
            key={m.id}
            onClick={() => setMarket(m.id)}
            className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap ${
              market === m.id ? 'bg-primary-600 text-white' : 'bg-white text-gray-600'
            }`}
          >
            {m.emoji} {m.name}
          </button>
        ))}
      </div>
      {/* 分数筛选 */}
      <div className="flex gap-2">
        {[0, 50, 60, 75].map((score) => (
          <button
            key={score}
            onClick={() => setMinScore(score)}
            className={`px-3 py-1 text-xs rounded ${
              minScore === score ? 'bg-primary-600 text-white' : 'bg-white text-gray-600'
            }`}
          >
            {score === 0 ? '全部' : `${score}+`}
          </button>
        ))}
      </div>
      {/* 列表 */}
      {isLoading ? (
        <div className="text-center py-8">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary-600" />
        </div>
      ) : profiles.length === 0 ? (
        <div className="text-center py-8 text-gray-500">暂无数据</div>
      ) : (
        <div className="space-y-2">
          {profiles.map((p) => (
            <div key={`${p.trader_id}-${p.market}`} className="block bg-white rounded-lg p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <a
                      href={`/m/profiles/${p.trader_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`px-2 py-0.5 text-xs font-bold rounded ${getLevelColor(p.smart_level)}`}
                    >
                      {p.smart_score.toFixed(0)}
                    </a>
                    <Link
                      href={`/m/profiles/${p.trader_id}`}
                      className="text-sm font-medium text-gray-900 truncate hover:text-primary-600"
                    >
                      {p.trader_name || p.trader_id.slice(0, 10)}
                    </Link>
                    <a
                      href={`https://polymarket.com/profile/${p.trader_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block w-4 h-4 rounded overflow-hidden hover:opacity-80 transition-opacity flex-shrink-0"
                      title="在 Polymarket 查看"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/icons/polymarket.jpeg" alt="Polymarket" className="w-full h-full object-cover" />
                    </a>
                    <a
                      href={`https://polymarketanalytics.com/traders/${p.trader_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block w-4 h-4 rounded overflow-hidden hover:opacity-80 transition-opacity flex-shrink-0"
                      title="在 Polymarket Analytics 查看"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/icons/polymarket-anaytics.png"
                        alt="Analytics"
                        className="w-full h-full object-cover"
                      />
                    </a>
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-xs text-gray-500">
                    <span>{p.market}</span>
                    <span>胜率 {p.market_win_rate.toFixed(0)}%</span>
                    <span className={p.market_gain >= 0 ? 'text-green-600' : 'text-red-600'}>
                      {p.market_gain >= 0 ? '+' : ''}${Math.round(p.market_gain)}
                    </span>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-400 flex-shrink-0" />
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-center text-xs text-gray-400 pt-2">{profiles.length} 条记录</p>
    </div>
  )
}
