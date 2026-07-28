'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import { translateTaf, type TafTranslation } from '@/utils/taf-translator'

type TafForecastPayload = {
  success: boolean
  forecast?: {
    rawTaf: string | null
    reportType: string | null
    issueTimeUtc: string | null
    validToUtc: string | null
  } | null
  error?: string
}

type TafTranslationPopoverProps = {
  city: City
  displayHigh: string
  freshnessLabel: string
  freshnessClassName: string
  title: string
}

export function TafTranslationPopover({
  city,
  displayHigh,
  freshnessLabel,
  freshnessClassName,
  title,
}: TafTranslationPopoverProps) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rawTaf, setRawTaf] = useState('')
  const [translation, setTranslation] = useState<TafTranslation | null>(null)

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
    try {
      const response = await fetch(`/api/focus-weather/taf-forecast?cityId=${city.id}`, { cache: 'no-store' })
      const payload = (await response.json()) as TafForecastPayload
      const nextRawTaf = payload.forecast?.rawTaf?.trim()
      if (!response.ok || !payload.success || !nextRawTaf) {
        throw new Error(payload.error || '当前没有可用的原始 TAF')
      }
      setRawTaf(nextRawTaf)
      setTranslation(translateTaf(
        nextRawTaf,
        payload.forecast?.issueTimeUtc ?? null,
        city.timezone,
        city.country === '美国' ? 'F' : 'C',
      ))
    } catch (nextError) {
      setRawTaf('')
      setTranslation(null)
      setError(nextError instanceof Error ? nextError.message : 'TAF 解读失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void openTranslation()}
        className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md bg-white px-2 text-left shadow-sm ring-1 ring-slate-200 transition hover:bg-sky-50 hover:ring-sky-200 focus:outline-none focus:ring-2 focus:ring-sky-300"
        title={`${title}\n点击查看 TAF 解读`}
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
                aria-label={`${city.nameCn} TAF 解读`}
                className="fixed bottom-4 left-4 z-[100] flex max-h-[72vh] w-[min(620px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
              >
                <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-950">机场预报（TAF）解读</h2>
                      {translation ? (
                        <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                          {translation.reportType}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {city.nameCn} · {city.airportCode} · 规则解析，未使用 AI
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
                    <div className="flex h-28 items-center justify-center text-sm font-medium text-slate-500">正在读取 TAF…</div>
                  ) : error ? (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-800">
                      <AlertTriangle size={16} className="shrink-0" />
                      <span>{error}</span>
                    </div>
                  ) : translation ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                        <span>签发（当地） <strong className="font-semibold text-slate-700">{translation.issuedLabel}</strong></span>
                        <span>有效期（当地） <strong className="font-semibold text-slate-700">{translation.validLabel}</strong></span>
                      </div>

                      <div className="space-y-2">
                        {translation.groups.map((group) => (
                          <div key={group.key} className="grid gap-2 rounded-lg border border-slate-200 px-3 py-2.5 sm:grid-cols-[132px_1fr]">
                            <div className="border-slate-100 sm:border-r sm:pr-3">
                              <div className="text-[11px] font-bold text-sky-700">{group.label}</div>
                              <div className="mt-0.5 font-mono text-[10px] leading-relaxed text-slate-500">{group.timeLabel}</div>
                            </div>
                            <div className="self-center text-xs font-medium leading-relaxed text-slate-800">{group.summary}</div>
                          </div>
                        ))}
                      </div>

                      <details className="rounded-lg border border-slate-200 bg-slate-50/60">
                        <summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold text-slate-500 hover:text-slate-700">查看原始 TAF</summary>
                        <div className="border-t border-slate-200 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-600">
                          {rawTaf}
                        </div>
                      </details>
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
