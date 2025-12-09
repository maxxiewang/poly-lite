'use client'

import { MARKETS } from '@/config/markets'

interface EventFiltersProps {
  selectedSport: string
  onSportChange: (sport: string) => void
  minVolume: number
  onMinVolumeChange: (volume: number) => void
  hideStartedEvents: boolean
  onHideStartedEventsChange: (hide: boolean) => void
  dateRange: [string, string]
  onDateRangeChange: (range: [string, string]) => void
}

export function EventFilters({
  selectedSport,
  onSportChange,
  minVolume,
  onMinVolumeChange,
  hideStartedEvents,
  onHideStartedEventsChange,
  dateRange,
  onDateRangeChange,
}: EventFiltersProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {/* 市场快捷选择 */}
      <div className="flex flex-wrap gap-1">
        <button
          onClick={() => onSportChange('')}
          className={`px-2 py-0.5 text-xs rounded transition-colors ${
            selectedSport === '' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          全部
        </button>
        {MARKETS.map((m) => (
          <button
            key={m.id}
            onClick={() => onSportChange(m.id)}
            className={`px-1.5 py-0.5 text-xs rounded transition-colors ${
              selectedSport === m.id ? 'bg-primary-600 text-white' : `${m.color} hover:opacity-80`
            }`}
          >
            {m.emoji}
            {m.name}
          </button>
        ))}
      </div>
      {/* 分隔线 */}
      <div className="h-5 w-px bg-gray-300" />
      {/* 日期范围 */}
      <div className="flex items-center gap-1">
        <input
          type="date"
          value={dateRange[0]}
          onChange={(e) => onDateRangeChange([e.target.value, dateRange[1]])}
          className="px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-primary-500"
        />
        <span className="text-gray-400 text-xs">-</span>
        <input
          type="date"
          value={dateRange[1]}
          onChange={(e) => onDateRangeChange([dateRange[0], e.target.value])}
          className="px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-primary-500"
        />
      </div>
      {/* 最小交易量 */}
      <select
        value={minVolume}
        onChange={(e) => onMinVolumeChange(Number(e.target.value))}
        className="px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-primary-500"
      >
        <option value={10000}>&gt;$10K</option>
        <option value={50000}>&gt;$50K</option>
        <option value={100000}>&gt;$100K</option>
      </select>
    </div>
  )
}
