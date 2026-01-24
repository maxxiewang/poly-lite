'use client'

import Link from 'next/link'
import type { Event } from '@/types/event'
import { formatEndDate, formatVolume, getKeyTags, getVolumeBarWidth } from '@/utils/formatters'
import { cn } from '@/utils/cn'

interface EventCardProps {
  event: Event
  maxVolume?: number
}

export function EventCard({ event, maxVolume = 1000000 }: EventCardProps) {
  const keyTags = getKeyTags(event.tags)
  const volumeWidth = getVolumeBarWidth(event.volume, maxVolume)

  // 判断比赛状态（确保 UTC 时间正确解析）
  const parseUtc = (s: string) => new Date(s.replace(' ', 'T').replace(/Z$/, '') + 'Z')
  const eventTime = event.enddate ? parseUtc(event.enddate) : null
  const now = new Date()
  const isLive = eventTime && eventTime < now && eventTime > new Date(now.getTime() - 2 * 60 * 60 * 1000)
  const isUpcoming = eventTime && eventTime > now

  return (
    <Link href={`/event/${event.event_id}`}>
      <div className="bg-white rounded-xl shadow-md hover:shadow-lg transition-all duration-300 p-5 cursor-pointer border border-gray-100 hover:border-primary-200 hover:-translate-y-0.5 group">
        <div className="flex items-center gap-4">
          {/* 图标 */}
          {event.icon && (
            <div
              onClick={(e) => {
                e.preventDefault()
                const url = event.slug
                  ? `https://polymarket.com/event/${event.slug}`
                  : `https://polymarketanalytics.com/markets/${event.event_id}`
                window.open(url, '_blank')
              }}
              className="flex-shrink-0 w-12 h-12 relative hover:opacity-80 transition-opacity cursor-pointer"
              title={event.slug ? '在 Polymarket 查看' : '在 Polymarket Analytics 查看'}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={event.icon}
                alt={event.title}
                className="w-12 h-12 object-contain rounded-md"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            </div>
          )}

          {/* 左列：标题和标签 */}
          <div className="flex-1 min-w-0 flex flex-col justify-between">
            <div className="flex items-start gap-2 mb-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-gray-900 line-clamp-2 group-hover:text-primary-600 transition-colors">
                    {event.title}
                  </h3>
                  {event.ai_recommended && (
                    <span className="flex-shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-gradient-to-r from-purple-100 to-pink-100 text-purple-700 rounded-full border border-purple-200">
                      <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M10 2a6 6 0 00-6 6v3.586l-.707.707A1 1 0 004 14h12a1 1 0 00.707-1.707L16 11.586V8a6 6 0 00-6-6zM10 18a3 3 0 01-3-3h6a3 3 0 01-3 3z" />
                      </svg>
                      AI 推荐
                    </span>
                  )}
                </div>
                {/* 状态标签 */}
                {isLive && (
                  <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 text-xs font-medium bg-red-100 text-red-700 rounded-full">
                    <span className="w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse"></span>
                    Live
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 relative">
              {keyTags.map((tag, index) => (
                <div key={tag} className="relative">
                  <span
                    className="px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-700 rounded-full hover:bg-gray-200 transition-colors"
                  >
                    {tag}
                  </span>
                  {index === 0 && (
                    <div className="absolute -top-1 -right-1 flex gap-0.5">
                      {event.ai_recommended && (
                        <svg
                          className="w-3.5 h-3.5 text-purple-600 bg-white rounded-full"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path d="M10 2a6 6 0 00-6 6v3.586l-.707.707A1 1 0 004 14h12a1 1 0 00.707-1.707L16 11.586V8a6 6 0 00-6-6zM10 18a3 3 0 01-3-3h6a3 3 0 01-3 3z" />
                        </svg>
                      )}
                      {event.has_signals && (
                        <svg
                          className="w-3.5 h-3.5 text-blue-600 bg-white rounded-full"
                          fill="currentColor"
                          viewBox="0 0 20 20"
                        >
                          <path d="M10 2a8 8 0 100 16 8 8 0 000-16zm0 2a6 6 0 110 12 6 6 0 010-12zm0 2a4 4 0 100 8 4 4 0 000-8zm0 2a2 2 0 110 4 2 2 0 010-4z M10 10l4-4" />
                        </svg>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* 右列：时间和交易量 */}
          <div className="flex-shrink-0 flex flex-col items-end justify-between text-right">
            <div>
              <div className="text-sm font-medium text-gray-900">{formatEndDate(event.enddate_display || event.enddate)}</div>
            </div>
            <div className="mt-2">
              <div className="relative w-32 h-6 bg-gray-100 rounded-lg overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-primary-400 to-primary-600 transition-all duration-300 group-hover:from-primary-500 group-hover:to-primary-700"
                  style={{ width: `${volumeWidth}%` }}
                />
                <div className="absolute inset-0 flex items-center justify-center">
                  <span
                    className={cn('text-xs font-semibold', event.volume >= 1000000 ? 'text-white' : 'text-gray-700')}
                  >
                    {formatVolume(event.volume)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Link>
  )
}
