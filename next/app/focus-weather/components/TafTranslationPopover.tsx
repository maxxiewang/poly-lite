'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import { translateTaf, type TafTranslation } from '@/utils/taf-translator'

type TafReportPayload = {
  id?: number
  rawTaf: string | null
  reportType: string | null
  issueTimeUtc: string | null
  validFromUtc: string | null
  validToUtc: string | null
}

type TafForecastPayload = {
  success: boolean
  targetLocalDate?: string | null
  forecast?: TafReportPayload | null
  reports?: TafReportPayload[]
  error?: string
}

type TafReportView = {
  key: string
  rawTaf: string
  reportType: string | null
  translation: TafTranslation
}

type TafTranslationPopoverProps = {
  city: City
  displayHigh: string
  freshnessLabel: string
  freshnessClassName: string
  issueTimeUtc: string | null
  validFromUtc: string | null
  validToUtc: string | null
}

function formatLocalDate(value: Date, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

function formatLocalShort(value: string | null, timezone: string) {
  if (!value) return '未知'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '未知'
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`
}

export function TafTranslationPopover({
  city,
  displayHigh,
  freshnessLabel,
  freshnessClassName,
  issueTimeUtc,
  validFromUtc,
  validToUtc,
}: TafTranslationPopoverProps) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reports, setReports] = useState<TafReportView[]>([])
  const [targetLocalDate, setTargetLocalDate] = useState<string | null>(null)
  const [hoverPosition, setHoverPosition] = useState<{ left: number; top: number } | null>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  async function openTranslation() {
    setOpen(true)
    setLoading(true)
    setError(null)
    setReports([])
    try {
      const date = formatLocalDate(new Date(), city.timezone)
      const params = new URLSearchParams({
        cityId: String(city.id),
        history: '1',
        date,
      })
      const response = await fetch(`/api/focus-weather/taf-forecast?${params.toString()}`, { cache: 'no-store' })
      const payload = (await response.json()) as TafForecastPayload
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || 'TAF 报文加载失败')
      }

      const sourceReports = payload.reports
        ? payload.reports
        : payload.forecast
          ? [payload.forecast]
          : []
      const nextReports = sourceReports.flatMap((report, index) => {
        const rawTaf = report.rawTaf?.trim()
        if (!rawTaf) return []
        return [{
          key: String(report.id ?? `${report.issueTimeUtc ?? 'unknown'}:${index}`),
          rawTaf,
          reportType: report.reportType,
          translation: translateTaf(
            rawTaf,
            report.issueTimeUtc,
            city.timezone,
            city.country === '美国' ? 'F' : 'C',
          ),
        }]
      })
      if (!nextReports.length) throw new Error('当天没有已保存的 TAF 报文')
      setTargetLocalDate(payload.targetLocalDate ?? date)
      setReports(nextReports)
    } catch (nextError) {
      setReports([])
      setError(nextError instanceof Error ? nextError.message : 'TAF 解读失败')
    } finally {
      setLoading(false)
    }
  }

  const hoverTitle = [
    `签发（当地） ${formatLocalShort(issueTimeUtc, city.timezone)}`,
    `有效期（当地） ${formatLocalShort(validFromUtc, city.timezone)} → ${formatLocalShort(validToUtc, city.timezone)}`,
  ].join('\n')
  const issuedLocal = formatLocalShort(issueTimeUtc, city.timezone)
  const validFromLocal = formatLocalShort(validFromUtc, city.timezone)
  const validToLocal = formatLocalShort(validToUtc, city.timezone)

  function showHover(target: HTMLElement) {
    const rect = target.getBoundingClientRect()
    setHoverPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 368)),
      top: rect.bottom + 7,
    })
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setHoverPosition(null)
          void openTranslation()
        }}
        onMouseEnter={(event) => showHover(event.currentTarget)}
        onMouseLeave={() => setHoverPosition(null)}
        onFocus={(event) => showHover(event.currentTarget)}
        onBlur={() => setHoverPosition(null)}
        className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md bg-white px-2 text-left shadow-sm ring-1 ring-slate-200 transition hover:bg-sky-50 hover:ring-sky-200 focus:outline-none focus:ring-2 focus:ring-sky-300"
        aria-label={hoverTitle}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" aria-hidden="true" />
        <span className="shrink-0 text-[11px] font-bold tracking-wide text-slate-700">TAF</span>
        <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-slate-900">{displayHigh}</span>
        <span className={`truncate border-l border-slate-200 pl-1.5 text-[10px] font-semibold ${freshnessClassName}`}>
          {freshnessLabel}
        </span>
      </button>

      {hoverPosition && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="pointer-events-none fixed z-[110] w-[min(360px,calc(100vw-1rem))] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-500 shadow-xl"
              style={{ left: hoverPosition.left, top: hoverPosition.top }}
              role="tooltip"
            >
              <div>签发（当地） <strong className="font-bold text-slate-900">{issuedLocal}</strong></div>
              <div>有效期（当地） <strong className="font-bold text-slate-900">{validFromLocal} → {validToLocal}</strong></div>
            </div>,
            document.body,
          )
        : null}

      {open && typeof document !== 'undefined'
        ? createPortal(
            <>
              <button
                type="button"
                className="fixed inset-0 z-[90] cursor-default"
                aria-label="关闭 TAF 解读"
                onClick={() => setOpen(false)}
              />
              <section
                role="dialog"
                aria-modal="true"
                aria-label={`${city.nameCn} 当天 TAF 报文`}
                className="fixed bottom-4 left-4 z-[100] flex max-h-[78vh] w-[min(720px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
              >
                <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-950">当天机场预报（TAF）</h2>
                      {reports.length ? (
                        <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                          {reports.length} 份
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {city.nameCn} · {city.airportCode} · {targetLocalDate ?? formatLocalDate(new Date(), city.timezone)} · 当地时间
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    aria-label="关闭"
                  >
                    <X size={16} />
                  </button>
                </header>

                <div className="overflow-y-auto p-3">
                  {loading ? (
                    <div className="flex h-28 items-center justify-center text-sm font-medium text-slate-500">正在读取当天 TAF…</div>
                  ) : error ? (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-800">
                      <AlertTriangle size={16} className="shrink-0" />
                      <span>{error}</span>
                    </div>
                  ) : reports.length ? (
                    <div className="space-y-4">
                      {reports.map((report) => (
                        <article key={report.key} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 font-bold text-sky-700">
                              {report.translation.reportType || report.reportType || 'TAF'}
                            </span>
                            <span>签发（当地） <strong className="font-semibold text-slate-700">{report.translation.issuedLabel}</strong></span>
                            <span>有效期（当地） <strong className="font-semibold text-slate-700">{report.translation.validLabel}</strong></span>
                          </div>

                          <div className="space-y-2 p-3">
                            {report.translation.groups.map((group) => (
                              <div key={group.key} className="grid gap-2 rounded-lg border border-slate-200 px-3 py-2.5 sm:grid-cols-[132px_1fr]">
                                <div className="border-slate-100 sm:border-r sm:pr-3">
                                  <div className="text-[11px] font-bold text-sky-700">{group.label}</div>
                                  <div className="mt-0.5 font-mono text-[10px] leading-relaxed text-slate-500">{group.timeLabel}</div>
                                </div>
                                <div className="self-center text-xs font-medium leading-relaxed text-slate-800">{group.summary}</div>
                              </div>
                            ))}
                          </div>

                          <div className="border-t border-slate-200 bg-slate-50/70 px-3 py-2.5">
                            <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">原始 TAF</div>
                            <div className="break-words font-mono text-[11px] leading-relaxed text-slate-700">{report.rawTaf}</div>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : null}
                </div>
              </section>
            </>,
            document.body,
          )
        : null}
    </>
  )
}
