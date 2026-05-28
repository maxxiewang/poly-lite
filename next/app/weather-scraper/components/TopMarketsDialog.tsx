'use client'

import { useEffect, useState } from 'react'
import { X, TrendingUp, Loader2, ExternalLink } from 'lucide-react'
import type { City } from '@/app/weatherlist/types'
import type { TopMarket } from '@/services/weather-market/top-markets-service'

interface TopMarketsDialogProps {
  city: City | null
  onClose: () => void
}

function getFormattedDateForUrl(date = new Date()) {
  const months = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ]
  return `${months[date.getMonth()]}-${date.getDate()}-${date.getFullYear()}`
}

function buildCityEventSlug(cityNameEn: string, dateSlug: string) {
  return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${dateSlug}`
}

function formatPct(value: number | null) {
  if (value == null) return '--'
  return `${(value * 100).toFixed(1)}%`
}

export function TopMarketsDialog({ city, onClose }: TopMarketsDialogProps) {
  const [markets, setMarkets] = useState<TopMarket[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!city) {
      setMarkets([])
      setError(null)
      return
    }

    const dateSlug = getFormattedDateForUrl()
    const slug = buildCityEventSlug(city.nameEn, dateSlug)

    setLoading(true)
    setError(null)

    fetch(`/api/weather-market/top-markets?slug=${encodeURIComponent(slug)}`)
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          throw new Error(data.error || `HTTP ${res.status}`)
        }
        return res.json()
      })
      .then((data: { success: boolean; markets?: TopMarket[]; error?: string }) => {
        if (!data.success) throw new Error(data.error || '请求失败')
        setMarkets(data.markets ?? [])
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : '未知错误')
      })
      .finally(() => {
        setLoading(false)
      })
  }, [city])

  if (!city) return null

  const eventSlug = buildCityEventSlug(city.nameEn, getFormattedDateForUrl())
  const eventUrl = `https://polymarket.com/event/${eventSlug}`

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        className="bg-white rounded-xl shadow-xl w-full max-w-md mx-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 bg-gray-50">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-blue-600" />
            <h3 className="font-semibold text-gray-900">
              {city.nameCn || city.nameEn} - 活跃市场 Top3
            </h3>
          </div>
          <button
            onClick={onClose}
            className="flex items-center justify-center w-7 h-7 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
              <span className="ml-2 text-sm text-gray-600">加载市场中...</span>
            </div>
          ) : error ? (
            <div className="text-center py-6 text-red-600 text-sm">
              <p className="font-medium">加载失败</p>
              <p className="text-red-500 mt-1">{error}</p>
            </div>
          ) : markets.length === 0 ? (
            <div className="text-center py-6 text-gray-500 text-sm">
              暂无活跃市场（NO &lt; 0.99）
            </div>
          ) : (
            <div className="space-y-3">
              {markets.map((market, index) => (
                <div
                  key={market.marketId}
                  className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg border border-gray-100"
                >
                  <div className="flex-shrink-0 w-6 h-6 flex items-center justify-center rounded-full bg-blue-100 text-blue-700 text-xs font-bold">
                    {index + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-gray-900 truncate">
                      {market.label}
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-xs text-gray-500">
                      <span>YES: <span className="font-semibold text-green-600">{formatPct(market.yesPrice)}</span></span>
                      <span>NO: <span className="font-semibold text-red-600">{formatPct(market.noPrice)}</span></span>
                      {market.volume != null && (
                        <span>Vol: ${market.volume.toLocaleString()}</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-gray-200 bg-gray-50 flex items-center justify-between">
          <span className="text-xs text-gray-400">
            过滤条件: NO &lt; 99%
          </span>
          <a
            href={eventUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 hover:underline"
          >
            <ExternalLink className="w-3 h-3" />
            打开 Polymarket
          </a>
        </div>
      </div>
    </div>
  )
}
