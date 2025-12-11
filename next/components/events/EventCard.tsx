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

  return (
    <Link href={`/event/${event.event_id}`}>
      <div className="bg-white rounded-lg shadow-sm hover:shadow-md transition-all duration-200 p-4 cursor-pointer border border-gray-100 hover:border-primary-200">
        <div className="flex items-center gap-3">
          {/* 图标 */}
          {event.icon && (
            <div
              onClick={(e) => {
                e.preventDefault()
                window.open(`https://polymarket.com/event/${event.event_id}`, '_blank')
              }}
              className="flex-shrink-0 w-10 h-10 relative hover:opacity-80 transition-opacity cursor-pointer"
              title="在 Polymarket 查看"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={event.icon}
                alt={event.title}
                className="w-10 h-10 object-contain"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            </div>
          )}

          {/* 左列：标题和标签 */}
          <div className="flex-1 min-w-0 flex flex-col justify-between">
            <div className="flex items-start gap-2 mb-2">
              <h3 className="text-base font-semibold text-gray-900 line-clamp-2 flex-1">{event.title}</h3>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <div
                  onClick={(e) => {
                    e.preventDefault()
                    window.open(`https://polymarket.com/event/${event.event_id}`, '_blank')
                  }}
                  className="inline-block w-4 h-4 rounded overflow-hidden hover:opacity-80 transition-opacity cursor-pointer"
                  title="在 Polymarket 查看"
                >
                  <Image
                    src="/icons/polymarket.jpeg"
                    alt="Polymarket"
                    width={16}
                    height={16}
                    className="object-cover"
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
                <div
                  onClick={(e) => {
                    e.preventDefault()
                    window.open(`https://polymarketanalytics.com/markets/${event.event_id}`, '_blank')
                  }}
                  className="inline-block w-4 h-4 rounded overflow-hidden hover:opacity-80 transition-opacity cursor-pointer"
                  title="在 Polymarket Analytics 查看"
                >
                  <Image
                    src="/icons/polymarket-anaytics.png"
                    alt="Analytics"
                    width={16}
                    height={16}
                    className="object-cover"
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {keyTags.map((tag) => (
                <span key={tag} className="px-2 py-0.5 text-xs font-medium bg-gray-100 text-gray-700 rounded">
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
            <div className="relative w-28 h-5 bg-gray-100 rounded overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-primary-400 to-primary-600 transition-all duration-300"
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
    </Link>
  )
}
