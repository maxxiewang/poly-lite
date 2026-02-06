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
    <div className="space-y-4">
      {/* 市场选择 */}
      <div>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => onSportChange('')}
            className={`px-3 py-2 text-xs font-medium rounded-lg transition-all duration-200 ${
              selectedSport === ''
                ? 'bg-primary-600 text-white shadow-md'
                : 'bg-gray-50 text-gray-700 hover:bg-gray-100 border border-gray-200'
            }`}
          >
            全部
          </button>
          {MARKETS.map((m) => (
            <button
              key={m.id}
              onClick={() => onSportChange(m.id)}
              className={`px-3 py-2 text-xs font-medium rounded-lg transition-all duration-200 flex items-center justify-center gap-1.5 ${
                selectedSport === m.id
                  ? 'bg-primary-600 text-white shadow-md'
                  : 'bg-gray-50 text-gray-700 hover:bg-gray-100 border border-gray-200'
              }`}
            >
              {m.emoji}
              <span>{m.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 日期范围 */}
      <div>
        <div className="space-y-2">
          <div>
            <input
              type="date"
              value={dateRange[0]}
              onChange={(e) => onDateRangeChange([e.target.value, dateRange[1]])}
              className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all duration-200"
            />
          </div>
          <div>
            <input
              type="date"
              value={dateRange[1]}
              onChange={(e) => onDateRangeChange([dateRange[0], e.target.value])}
              className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all duration-200"
            />
          </div>
        </div>
      </div>

      <div>
        <select
          value={minVolume}
          onChange={(e) => onMinVolumeChange(Number(e.target.value))}
          className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all duration-200 bg-white"
        >
          <option value={5000}>&gt;$5K</option>
          <option value={10000}>&gt;$10K</option>
          <option value={50000}>&gt;$50K</option>
          <option value={100000}>&gt;$100K</option>
        </select>
      </div>
    </div>
  )
}
