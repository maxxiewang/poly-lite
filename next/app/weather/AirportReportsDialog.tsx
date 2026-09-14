'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, FileText, X } from 'lucide-react'

import type { WeatherCity } from './cities'
import { translateMetar, translateTaf } from './airport-report-translator'

type MetarRow = { observedAtUtc: string; observedAtLocal: string; tempC: number | null; dewpointC: number | null; rawText: string }
type TafReport = { id: string; rawTaf: string; issueTimeUtc: string | null; validFromUtc: string | null; validToUtc: string | null; mostRecent: boolean }
type TafResponse = { success: boolean; reports?: TafReport[]; error?: string; detail?: string }

export function AirportReportsDialog({
  city,
  metarRows,
  initialTab,
  onClose,
}: {
  city: WeatherCity
  metarRows: MetarRow[]
  initialTab: 'metar' | 'taf'
  onClose: () => void
}) {
  const [tab, setTab] = useState(initialTab)
  const [tafReports, setTafReports] = useState<TafReport[] | null>(null)
  const [tafError, setTafError] = useState<string | null>(null)
  const unit = city.country === '美国' ? 'F' : 'C'

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  useEffect(() => {
    if (tab !== 'taf' || tafReports || tafError) return
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch(`/api/weather-dashboard/taf?cityId=${city.id}`, { cache: 'no-store' })
        const payload = await response.json() as TafResponse
        if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || 'TAF 报文加载失败')
        if (!cancelled) setTafReports(payload.reports ?? [])
      } catch (error) {
        if (!cancelled) setTafError(error instanceof Error ? error.message : 'TAF 报文加载失败')
      }
    })()
    return () => { cancelled = true }
  }, [city.id, tab, tafError, tafReports])

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 px-3 py-4 backdrop-blur-sm" onMouseDown={onClose}>
      <section role="dialog" aria-modal="true" aria-label={`${city.nameCn} 机场报文`} className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0"><div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><FileText size={14} />机场原报文与规则翻译</div><h2 className="mt-1 text-base font-semibold text-foreground">{city.nameCn} · {city.airportCode}</h2><p className="text-xs text-subtle-foreground">规则解析，未使用 AI；时间均为当地时间。</p></div>
          <button type="button" onClick={onClose} className="rounded-md border border-border p-1.5 text-muted-foreground hover:bg-surface-muted" aria-label="关闭"><X size={16} /></button>
        </header>
        <div className="flex border-b border-border px-4"><button type="button" onClick={() => setTab('metar')} className={`border-b-2 px-3 py-2 text-sm font-medium ${tab === 'metar' ? 'border-teal-600 text-teal-700 dark:border-teal-400 dark:text-teal-400' : 'border-transparent text-muted-foreground'}`}>M · METAR {metarRows.length}</button><button type="button" onClick={() => setTab('taf')} className={`border-b-2 px-3 py-2 text-sm font-medium ${tab === 'taf' ? 'border-teal-600 text-teal-700 dark:border-teal-400 dark:text-teal-400' : 'border-transparent text-muted-foreground'}`}>TAF</button></div>
        <div className="overflow-y-auto p-3">
          {tab === 'metar' ? <MetarList rows={metarRows} unit={unit} /> : <TafList reports={tafReports} error={tafError} city={city} unit={unit} />}
        </div>
      </section>
    </div>
  )
}

function MetarList({ rows, unit }: { rows: MetarRow[]; unit: 'C' | 'F' }) {
  if (!rows.length) return <EmptyState text="当天暂无 METAR 原报文" />
  return <div className="space-y-3">{rows.map((row) => {
    const translation = translateMetar(row.rawText, unit)
    return <article key={`${row.observedAtUtc}-${row.rawText}`} className="overflow-hidden rounded-lg border border-border"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-muted bg-surface-muted px-3 py-2"><div><span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-700">{translation.reportType}</span><span className="ml-2 font-mono text-xs text-muted-foreground">{row.observedAtLocal}</span></div><span className="font-mono text-xs font-semibold text-foreground">{row.tempC == null ? '--' : `${row.tempC}°C`} · 露点 {row.dewpointC == null ? '--' : `${row.dewpointC}°C`}</span></div><div className="break-all bg-slate-950 px-3 py-2 font-mono text-xs leading-5 text-slate-100">{row.rawText}</div><div className="grid gap-px bg-border-muted sm:grid-cols-2">{translation.items.map((item) => <div key={item.label} className="bg-surface px-3 py-2"><div className="flex justify-between gap-2"><span className="text-xs font-semibold text-muted-foreground">{item.label}</span><span className="font-mono text-[10px] text-subtle-foreground">{item.raw}</span></div><p className="mt-1 text-xs text-foreground">{item.value}</p></div>)}{translation.remarks ? <div className="bg-surface px-3 py-2 sm:col-span-2"><p className="text-xs font-semibold text-muted-foreground">备注（RMK 原文）</p><p className="mt-1 break-all font-mono text-xs text-subtle-foreground">{translation.remarks}</p></div> : null}</div></article>
  })}</div>
}

function TafList({ reports, error, city, unit }: { reports: TafReport[] | null; error: string | null; city: WeatherCity; unit: 'C' | 'F' }) {
  if (error) return <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-800"><AlertTriangle size={16} />{error}</div>
  if (!reports) return <p className="py-12 text-center text-sm text-muted-foreground">正在读取当前 TAF…</p>
  if (!reports.length) return <EmptyState text="上游当前未提供该机场 TAF 报文" />
  return <div className="space-y-3">{reports.map((report) => {
    const translation = translateTaf(report.rawTaf, report.issueTimeUtc, report.validFromUtc, report.validToUtc, city.timezone, unit)
    return <article key={report.id} className="overflow-hidden rounded-lg border border-border"><div className="border-b border-border-muted bg-surface-muted px-3 py-2"><div className="flex flex-wrap items-center gap-2"><span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">{translation.reportType}</span>{report.mostRecent ? <span className="text-[10px] font-semibold text-teal-700">当前版本</span> : null}</div><p className="mt-1 text-xs text-muted-foreground">签发 {translation.issuedLabel} · 有效期 {translation.validLabel}</p></div><div className="break-all bg-slate-950 px-3 py-2 font-mono text-xs leading-5 text-slate-100">{report.rawTaf}</div><div className="space-y-2 p-3">{translation.groups.map((group, index) => <div key={`${group.label}-${index}`} className="rounded-md bg-surface-muted px-3 py-2"><div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-xs font-semibold text-foreground">{group.label}</span><span className="text-[11px] text-muted-foreground">{group.timeLabel}</span></div><p className="mt-1 text-xs leading-5 text-muted-foreground">{group.summary}</p></div>)}</div></article>
  })}<p className="text-xs text-subtle-foreground">公开 AviationWeather 接口仅返回当前可用 TAF；原系统的入库历史版本不再依赖。</p></div>
}

function EmptyState({ text }: { text: string }) {
  return <p className="py-12 text-center text-sm text-muted-foreground">{text}</p>
}
