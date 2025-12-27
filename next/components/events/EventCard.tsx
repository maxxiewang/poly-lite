'use client'

import Link from 'next/link'
import Image from 'next/image'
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

  // 判断比赛状态
  const isLive = event.enddate && new Date(event.enddate) < new Date() && new Date(event.enddate) > new Date(Date.now() - 2 * 60 * 60 * 1000)
  const isUpcoming = event.enddate && new Date(event.enddate) > new Date()

  return (
    <Link href={`/event/${event.event_id}`}>
      <div className="bg-white rounded-xl shadow-md hover:shadow-lg transition-all duration-300 p-4 cursor-pointer border border-gray-100 hover:border-primary-200 hover:-translate-y-1 group">
        <div className="flex items-center gap-3">
          {/* 图标 */}
          {event.icon && (
            <div
              onClick={(e) => {
                e.preventDefault()
                window.open(`https://polymarket.com/event/${event.event_id}`, '_blank')
              }}
              className="flex-shrink-0 w-12 h-12 relative hover:opacity-80 transition-opacity cursor-pointer"
              title="在 Polymarket 查看"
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
                <h3 className="text-base font-semibold text-gray-900 line-clamp-2 group-hover:text-primary-600 transition-colors">
                  {event.title}
                </h3>
                {/* 状态标签 */}
                {isLive && (
                  <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 text-xs font-medium bg-red-100 text-red-700 rounded-full">
                    <span className="w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse"></span>
                    Live
                  </span>
                )}
                {isUpcoming && (
                  <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 text-xs font-medium bg-green-100 text-green-700 rounded-full">
                    Upcoming
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0 opacity-70 group-hover:opacity-100 transition-opacity">
                <div
                  onClick={(e) => {
                    e.preventDefault()
                    window.open(`https://polymarket.com/event/${event.event_id}`, '_blank')
                  }}
                  className="inline-block w-5 h-5 rounded-md overflow-hidden hover:opacity-80 transition-opacity cursor-pointer p-0.5 bg-gray-50 hover:bg-gray-100"
                  title="在 Polymarket 查看"
                >
                  <Image
                    src="/icons/polymarket.jpeg"
                    alt="Polymarket"
                    width={16}
                    height={16}
                    className="object-cover rounded-sm"
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
                <div
                  onClick={(e) => {
                    e.preventDefault()
                    window.open(`https://polymarketanalytics.com/markets/${event.event_id}`, '_blank')
                  }}
                  className="inline-block w-5 h-5 rounded-md overflow-hidden hover:opacity-80 transition-opacity cursor-pointer p-0.5 bg-gray-50 hover:bg-gray-100"
                  title="在 Polymarket Analytics 查看"
                >
                  <Image
                    src="/icons/polymarket-anaytics.png"
                    alt="Analytics"
                    width={16}
                    height={16}
                    className="object-cover rounded-sm"
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {keyTags.map((tag) => (
                <span key={tag} className="px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-700 rounded-full hover:bg-gray-200 transition-colors">
                  {tag}
                </span>
              ))}
            </div>
          </div>

          {/* 右列：时间、运动类型和交易量 */}
          <div className="flex-shrink-0 flex flex-col items-end justify-between text-right">
            <div>
              <div className="text-sm font-medium text-gray-900">{formatEndDate(event.enddate)}</div>
              {event.sport_type && <div className="text-xs text-gray-500 mt-0.5">{event.sport_type}</div>}
            </div>
            <div className="mt-2">
              <div className="text-xs text-gray-500 mb-1">交易量</div>
              <div className="relative w-32 h-6 bg-gray-100 rounded-lg overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-primary-400 to-primary-600 transition-all duration-300 group-hover:from-primary-500 group-hover:to-primary-700"
                  style={{ width: `${volumeWidth}%` }}
                />
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className={cn('text-xs font-semibold', event.volume >= 1000000 ? 'text-white' : 'text-gray-700')}>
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
