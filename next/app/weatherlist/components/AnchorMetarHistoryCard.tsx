'use client'

import { cloudCodeLabel, formatObservedTime } from '../helpers'
import type { AnchorMetarRow } from '../types'

type AnchorMetarHistoryCardProps = {
  stationId: string
  localDate?: string
  rows: AnchorMetarRow[]
}

export function AnchorMetarHistoryCard({
  stationId,
  localDate,
  rows,
}: AnchorMetarHistoryCardProps) {
  return (
    <div className="rounded-lg overflow-hidden border border-gray-200">
      <div className="border-b border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold text-gray-800">
        当日锚点 METAR
      </div>
      <div className="p-3">
        <div className="mb-3 text-xs text-gray-500">
          {stationId} | {localDate || '--'} | 当天全量锚点观测
        </div>
        {rows.length === 0 ? (
          <div className="text-sm text-gray-500">今天还没有可展示的锚点 METAR 记录。</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">时间</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">温度</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">露点</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">温差</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">风</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">云量</th>
                  <th className="px-2 py-2 text-left font-semibold text-gray-500">天气现象</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((row) => (
                  <tr key={`${row.observed_at_utc}-${row.temp_c ?? '--'}`} className="hover:bg-gray-50/50">
                    <td className="px-2 py-2 font-mono text-gray-900">{formatObservedTime(row.observed_at_local)}</td>
                    <td className="px-2 py-2 text-gray-700">{row.temp_c ?? '--'}°C</td>
                    <td className="px-2 py-2 text-gray-700">{row.dewpoint_c ?? '--'}°C</td>
                    <td className="px-2 py-2 text-gray-700">{row.spread_c ?? '--'}°C</td>
                    <td className="px-2 py-2 text-gray-700">
                      {row.wind_dir_deg ?? '--'}° / {row.wind_speed_mps ?? '--'}m/s
                    </td>
                    <td className="px-2 py-2 text-gray-700">{cloudCodeLabel(row.cloud_code)}</td>
                    <td className="px-2 py-2 text-gray-700">{row.weather_text || '--'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
