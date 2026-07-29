'use client'

import { useEffect, useMemo } from 'react'
import { FileText, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import { translateMetar } from '@/utils/metar-translator'

export type MetarReportRow = {
  observed_at_utc: string
  observed_at_local: string
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  raw_text: string
}

function localDate(city: City, rows: MetarReportRow[]) {
  const rowDate = rows.find((row) => row.observed_at_local)?.observed_at_local?.slice(0, 10)
  if (rowDate) return rowDate
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: city.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function localTime(row: MetarReportRow) {
  return row.observed_at_local || row.observed_at_utc || '--'
}

export function MetarReportsDialog({
  city,
  rows,
  onClose,
}: {
  city: City | null
  rows: MetarReportRow[]
  onClose: () => void
}) {
  useEffect(() => {
    if (!city) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [city, onClose])

  const reports = useMemo(() => rows.map((row) => ({
    row,
    translation: translateMetar(row.raw_text, city?.country === '美国' ? 'F' : 'C'),
  })), [city?.country, rows])

  if (!city) return null

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/45 px-2 py-3 backdrop-blur-sm sm:px-4" onMouseDown={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${city.nameCn} 当天 METAR 原报文与翻译`}
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-3 py-2.5 sm:px-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <FileText size={14} />
              当天 METAR 原报文与中文解读
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="truncate text-base font-semibold text-slate-950">
              {city.nameCn} · {city.airportCode || '--'} · {localDate(city, rows)}
              </span>
              <span className="text-[11px] text-slate-500">METAR {rows.length} 条 · 规则解析，未使用 AI</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
            title="关闭"
            aria-label="关闭 METAR 原报文"
          >
            <X size={15} />
          </button>
        </header>

        <div className="overflow-y-auto p-2 sm:p-2.5">
          {reports.length ? (
            <div className="space-y-2">
              {reports.map(({ row, translation }) => (
                <article key={`${row.observed_at_utc}-${row.raw_text}`} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-100 bg-slate-50 px-2.5 py-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">{translation.reportType}</span>
                      <span className="font-mono text-[11px] font-semibold text-slate-600">{localTime(row)}</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold text-slate-500">
                      <span className="text-rose-600">{row.temp_c == null ? '--' : `${row.temp_c.toFixed(0)}°C`}</span>
                      <span>露点 {row.dewpoint_c == null ? '--' : `${row.dewpoint_c.toFixed(0)}°C`}</span>
                      <span>温差 {row.spread_c == null ? '--' : `${row.spread_c.toFixed(0)}°C`}</span>
                    </div>
                  </div>

                  <div className="border-b border-slate-200 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] leading-4 text-slate-100">
                    {row.raw_text || '--'}
                  </div>

                  <div className="grid gap-px bg-slate-100 sm:grid-cols-2 lg:grid-cols-3">
                    {translation.items.map((item) => (
                      <div
                        key={item.key}
                        className={`bg-white px-2.5 py-1.5 ${item.key === 'clouds' ? 'lg:col-span-2' : ''}`}
                      >
                        <div className="flex items-baseline justify-between gap-1.5">
                          <span className="text-[10px] font-bold text-slate-500">{item.label}</span>
                          <span className="truncate font-mono text-[9px] text-slate-400">{item.raw}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-medium leading-4 text-slate-800">{item.value}</div>
                      </div>
                    ))}
                    {translation.remarks ? (
                      <div className="bg-white px-2.5 py-1.5 sm:col-span-2 lg:col-span-3">
                        <div className="text-[10px] font-bold text-slate-500">备注（RMK，保留原文）</div>
                        <div className="mt-0.5 break-words font-mono text-[10px] leading-4 text-slate-600">{translation.remarks}</div>
                      </div>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-sm font-semibold text-slate-500">
              当天暂无 METAR 原报文
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
