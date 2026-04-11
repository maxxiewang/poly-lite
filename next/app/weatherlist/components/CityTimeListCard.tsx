'use client'

import type { City } from '../cities'
import { WeatherCardShell } from './WeatherCardShell'

type CityTimeListCardProps = {
  expanded: boolean
  onToggle: () => void
  cities: City[]
  currentDates: Record<number, string>
  currentTimes: Record<number, string>
  todayUrlDate: string
}

export function CityTimeListCard({
  expanded,
  onToggle,
  cities,
  currentDates,
  currentTimes,
  todayUrlDate,
}: CityTimeListCardProps) {
  return (
    <WeatherCardShell
      expanded={expanded}
      onToggle={onToggle}
      title="全球城市时间列表"
      subtitle="实时显示各城市当地时间，按 UTC+12 到 UTC-8 排列"
      headerClassName="bg-gradient-to-r from-teal-500/5 to-cyan-500/5"
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-12">
                序号
              </th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                城市信息
              </th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-20">
                时区
              </th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-28">
                日期
              </th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-40">
                时间
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {cities.map((city) => (
              <tr key={city.id} className="hover:bg-gray-50/50 transition-colors">
                <td className="px-3 py-1.5 text-xs text-gray-500 text-center">{city.id}</td>
                <td className="px-3 py-1.5">
                  <a
                    href={`https://polymarket.com/event/highest-temperature-in-${city.nameEn
                      .toLowerCase()
                      .replace(/\s+/g, '-')}-on-${todayUrlDate}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 flex-wrap hover:text-teal-600 transition-colors cursor-pointer"
                  >
                    <span className="text-sm text-gray-700">{city.country}</span>
                    <span className="text-sm font-medium text-gray-900 hover:underline">{city.nameEn}</span>
                    <span className="text-gray-300 text-xs">|</span>
                    <span className="text-sm text-gray-700">{city.nameCn}</span>
                  </a>
                </td>
                <td className="px-3 py-1.5 text-xs text-gray-500 font-mono">{city.utcOffset}</td>
                <td className="px-3 py-1.5 text-xs text-gray-500">{currentDates[city.id] || '--'}</td>
                <td className="px-3 py-1.5">
                  <span className="text-xl font-mono text-teal-600 font-bold tracking-wide">
                    {currentTimes[city.id] || '--:--:--'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </WeatherCardShell>
  )
}
