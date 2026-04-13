'use client'

import type { City } from '../types'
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
              <th className="w-12 px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">序号</th>
              <th className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">城市信息</th>
              <th className="w-20 px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">时区</th>
              <th className="w-28 px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">日期</th>
              <th className="w-40 px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500">时间</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {cities.map((city) => (
              <tr key={city.id} className="transition-colors hover:bg-gray-50/50">
                <td className="px-3 py-1.5 text-center text-xs text-gray-500">{city.id}</td>
                <td className="px-3 py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm text-gray-700">{city.country}</span>
                    <a
                      href={`https://polymarket.com/event/highest-temperature-in-${city.nameEn
                        .toLowerCase()
                        .replace(/\s+/g, '-')}-on-${todayUrlDate}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-gray-900 transition-colors hover:text-teal-600 hover:underline"
                    >
                      {city.nameEn}
                    </a>
                    <span className="text-xs text-gray-300">|</span>
                    <a
                      href={`https://polymarket.com/event/highest-temperature-in-${city.nameEn
                        .toLowerCase()
                        .replace(/\s+/g, '-')}-on-${todayUrlDate}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-gray-700 transition-colors hover:text-teal-600 hover:underline"
                    >
                      {city.nameCn}
                    </a>
                    {city.airportName ? (
                      <>
                        <span className="text-xs text-gray-300">|</span>
                        <span className="text-sm text-gray-700">{city.airportName}</span>
                      </>
                    ) : null}
                    {city.airportCode ? (
                      <>
                        <span className="text-xs text-gray-300">|</span>
                        <span className="font-mono text-[13px] text-teal-700">{city.airportCode}</span>
                      </>
                    ) : null}
                  </div>
                </td>
                <td className="px-3 py-1.5 font-mono text-xs text-gray-500">{city.utcOffset}</td>
                <td className="px-3 py-1.5 text-xs text-gray-500">{currentDates[city.id] || '--'}</td>
                <td className="px-3 py-1.5">
                  <span className="text-xl font-bold tracking-wide text-teal-600 font-mono">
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
