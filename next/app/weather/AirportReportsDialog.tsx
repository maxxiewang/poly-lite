'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

import type { WeatherCity } from './cities'
import { translateMetar, translateTaf } from './airport-report-translator'
import { ConsoleMessage, ReportDrawer } from './weather-ui'
import type { TafReport, TafSummary } from './taf'
import { formatMetarTemperature, metarTemperatureSourceLabel, type MetarRow } from './metar-temperature'

type TafResponse = { success: boolean; reports?: TafReport[]; summary?: TafSummary; source?: 'archive' | 'live'; error?: string; detail?: string }

const TABS: Array<{ id: 'metar' | 'taf'; label: string }> = [
  { id: 'metar', label: 'METAR' },
  { id: 'taf', label: 'TAF' },
]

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
  const [tafSummary, setTafSummary] = useState<TafSummary | null>(null)
  const [tafSource, setTafSource] = useState<'archive' | 'live'>('archive')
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
        if (!cancelled) { setTafReports(payload.reports ?? []); setTafSummary(payload.summary ?? null); setTafSource(payload.source ?? 'archive') }
      } catch (error) {
        if (!cancelled) setTafError(error instanceof Error ? error.message : 'TAF 报文加载失败')
      }
    })()
    return () => { cancelled = true }
  }, [city.id, tab, tafError, tafReports])

  return (
    <ReportDrawer
      ariaLabel={`${city.nameCn} 机场报文`}
      title={`${city.nameCn} · ${city.airportCode}`}
      subtitle="机场原报文"
      meta={`规则解析，未使用 AI · 时间均为当地时间 · ${city.timezone}`}
      onClose={onClose}
    >
      <div className="sticky top-0 z-10 flex items-stretch gap-1 border-b border-border bg-surface px-2 sm:px-3" role="tablist">
        {TABS.map((item) => {
          const active = tab === item.id
          const count = item.id === 'metar' ? metarRows.length : tafReports?.length
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`border-b-2 px-2 py-2 font-mono text-[13px] font-semibold uppercase tracking-[0.1em] ${active ? 'border-teal-600 text-teal-700 dark:border-teal-400 dark:text-teal-400' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              {item.label}{count == null ? '' : ` ${count}`}
            </button>
          )
        })}
      </div>
      {tab === 'metar' ? <MetarList rows={metarRows} unit={unit} /> : <TafList reports={tafReports} summary={tafSummary} source={tafSource} error={tafError} city={city} unit={unit} />}
    </ReportDrawer>
  )
}

function MetarList({ rows, unit }: { rows: MetarRow[]; unit: 'C' | 'F' }) {
  if (!rows.length) return <ConsoleMessage text="当天暂无 METAR 原报文" />
  return (
    <div className="divide-y divide-border-muted">
      {rows.map((row) => {
        const translation = translateMetar(row.rawText, unit, { temp: row.tempC, dewp: row.dewpointC })
        return (
          <article key={`${row.observedAtUtc}-${row.rawText}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-mono text-sm font-semibold tabular-nums text-foreground">{row.observedAtLocal}</span>
                <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-subtle-foreground">{translation.reportType}</span>
              </div>
              <span className="font-mono text-[13px] tabular-nums text-muted-foreground">气温 <span title={metarTemperatureSourceLabel(row.tempCSource)} className="font-semibold text-foreground">{formatMetarTemperature(row.tempC)}</span> · 露点 <span title={metarTemperatureSourceLabel(row.dewpointCSource)} className="font-semibold text-foreground">{formatMetarTemperature(row.dewpointC)}</span></span>
            </div>
            <p className="px-3 pb-1.5 text-[11px] text-subtle-foreground">气温来源：{metarTemperatureSourceLabel(row.tempCSource)} · 露点来源：{metarTemperatureSourceLabel(row.dewpointCSource)}</p>
            <pre className="overflow-x-auto border-y border-border-muted bg-slate-950 px-3 py-2 font-mono text-[13px] leading-5 text-slate-100">{row.rawText}</pre>
            <dl className="divide-y divide-border-muted bg-surface">
              {translation.items.map((item) => (
                <div key={item.label} className="grid gap-x-3 px-3 py-1.5 sm:grid-cols-[132px_minmax(0,1fr)_minmax(0,200px)]">
                  <dt className="text-[13px] font-semibold text-muted-foreground">{item.label}</dt>
                  <dd className="text-sm leading-5 text-foreground">{item.value}</dd>
                  <dd className="break-all font-mono text-[11px] leading-5 text-subtle-foreground sm:text-right">{item.raw}</dd>
                </div>
              ))}
              {translation.remarks ? (
                <div className="grid gap-x-3 px-3 py-1.5 sm:grid-cols-[132px_minmax(0,1fr)]">
                  <dt className="text-[13px] font-semibold text-muted-foreground">备注 RMK</dt>
                  <dd className="break-all font-mono text-[11px] leading-5 text-subtle-foreground">{translation.remarks}</dd>
                </div>
              ) : null}
            </dl>
          </article>
        )
      })}
    </div>
  )
}

function TafList({ reports, summary, source, error, city, unit }: { reports: TafReport[] | null; summary: TafSummary | null; source: 'archive' | 'live'; error: string | null; city: WeatherCity; unit: 'C' | 'F' }) {
  if (error) return <ConsoleMessage tone="warn" text={<><AlertTriangle size={13} className="mt-0.5 shrink-0" />{error}</>} />
  if (!reports) return <ConsoleMessage text="正在读取已采集 TAF…" />
  if (!reports.length) return <ConsoleMessage text="当前公开接口未返回该机场 TAF 报文" />
  return (
    <div className="divide-y divide-border-muted">
      {summary?.staleFallback ? <ConsoleMessage tone="warn" text="后台数据已陈旧或更新失败，以下为上次成功采集的报文；请核对签发时间与有效期" /> : null}
      {summary?.status === 'expired' ? <ConsoleMessage tone="warn" text="已存储 TAF 报文已过期，不能作为当前有效预报" /> : null}
      {reports.map((report) => {
        const translation = translateTaf(report.rawTaf, report.issueTimeUtc, report.validFromUtc, report.validToUtc, city.timezone, unit)
        return (
          <article key={report.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-subtle-foreground">{translation.reportType}</span>
                {report.mostRecent ? <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-teal-700 dark:text-teal-400">当前版本</span> : null}
              </div>
              <span className="font-mono text-[13px] tabular-nums text-muted-foreground">签发 <span className="text-foreground">{translation.issuedLabel}</span> · 有效期 <span className="text-foreground">{translation.validLabel}</span></span>
            </div>
            <pre className="overflow-x-auto border-y border-border-muted bg-slate-950 px-3 py-2 font-mono text-[13px] leading-5 text-slate-100">{report.rawTaf}</pre>
            <dl className="divide-y divide-border-muted">
              {translation.groups.map((group, index) => (
                <div key={`${group.label}-${index}`} className="grid gap-x-3 px-3 py-1.5 sm:grid-cols-[132px_minmax(0,1fr)]">
                  <dt className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold text-foreground">{group.label}<span className="font-mono text-[11px] font-normal tabular-nums text-subtle-foreground">{group.timeLabel}</span></dt>
                  <dd className="text-sm leading-5 text-muted-foreground">{group.summary}</dd>
                </div>
              ))}
            </dl>
          </article>
        )
      })}
      <p className="px-3 py-2 font-mono text-[11px] leading-5 text-subtle-foreground">数据来自{source === 'live' ? '当前公开 AviationWeather TAF 接口' : '后台采集的 AviationWeather TAF 归档'}。{summary?.checkedAtUtc ? `最近成功采集：${new Intl.DateTimeFormat('zh-CN', { timeZone: city.timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(summary.checkedAtUtc))}（城市当地时间）。` : ''}</p>
    </div>
  )
}
