'use client'

import { useEffect, useState } from 'react'
import type { BuenosAiresNwpAnalysisResponse } from '../types'

type BuenosAiresNwpAnalysisPanelProps = {
  data: NonNullable<BuenosAiresNwpAnalysisResponse['data']>
  loading: boolean
  error: string | null
  onRefresh: () => void
  href: string
}

function formatMetric(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return '--'
  return value.toFixed(digits)
}

function formatSignedMetric(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return '--'
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}`
}

function formatHourMinute(isoLike: string | null | undefined) {
  if (!isoLike) return '--'
  const timePart = isoLike.split('T')[1]
  if (!timePart) return isoLike
  return timePart.slice(0, 5)
}

function formatLocalDate(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(isoString))
}

function formatLocalTime(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(isoString))
}

function freshnessTone(status: 'fresh' | 'aging' | 'stale' | 'unknown') {
  if (status === 'fresh') return 'bg-emerald-100 text-emerald-700'
  if (status === 'aging') return 'bg-amber-100 text-amber-700'
  if (status === 'stale') return 'bg-rose-100 text-rose-700'
  return 'bg-gray-100 text-gray-600'
}

function freshnessLabel(status: 'fresh' | 'aging' | 'stale' | 'unknown') {
  if (status === 'fresh') return '较新'
  if (status === 'aging') return '接近更新'
  if (status === 'stale') return '可能过旧'
  return '未知'
}

function BuenosAiresLocalTime({ isoString, timeZone }: { isoString: string; timeZone: string }) {
  const [timeStr, setTimeStr] = useState(() => formatLocalTime(isoString, timeZone))
  const [dateStr, setDateStr] = useState(() => formatLocalDate(isoString, timeZone))

  useEffect(() => {
    setTimeStr(formatLocalTime(isoString, timeZone))
    setDateStr(formatLocalDate(isoString, timeZone))

    const timer = setInterval(() => {
      const now = new Date()
      setTimeStr(formatLocalTime(now.toISOString(), timeZone))
      setDateStr(formatLocalDate(now.toISOString(), timeZone))
    }, 1000)

    return () => clearInterval(timer)
  }, [isoString, timeZone])

  return (
    <div className="text-right">
      <div className="font-mono text-xl font-bold tracking-wide text-emerald-700">{timeStr}</div>
      <div className="text-[10px] text-gray-500">{dateStr}</div>
    </div>
  )
}

export function BuenosAiresNwpAnalysisPanel({
  data,
  loading,
  error,
  onRefresh,
  href,
}: BuenosAiresNwpAnalysisPanelProps) {
  return (
    <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-lime-50 px-3 py-3 shadow-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3 px-1">
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-lg font-semibold text-gray-900 hover:text-emerald-700 hover:underline"
          >
            布宜诺斯艾利斯 SAEZ
          </a>
          <BuenosAiresLocalTime isoString={data.generatedAt} timeZone={data.timezone} />
        </div>
        <div className="flex items-center gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-gray-500">
            <span className="rounded bg-white/80 px-1.5 py-0.5">高温区间 {formatMetric(data.marketView.high_temp_range_low_c)}°C - {formatMetric(data.marketView.high_temp_range_high_c)}°C</span>
            <span className="rounded bg-white/80 px-1.5 py-0.5">分歧 {formatMetric(data.marketView.high_temp_spread_c)}°C</span>
            <span className="rounded bg-white/80 px-1.5 py-0.5">页面刷新 {new Date(data.generatedAt).toLocaleTimeString('zh-CN', { hour12: false })}</span>
          </div>
          <button
            onClick={onRefresh}
            className="inline-flex items-center justify-center rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-700"
          >
            {loading ? '刷新中...' : '刷新'}
          </button>
        </div>
      </div>
      <div className="mt-1 px-1 text-xs text-gray-600">{data.thesis}</div>

      {error ? <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{error}</div> : null}

      <div className="mt-2 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="divide-y divide-gray-100">
          {data.models.map((model) => (
            <section key={model.modelKey} className="p-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <div className="text-sm font-semibold text-gray-900">{model.modelLabel}</div>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${freshnessTone(model.freshness.status)}`}>
                    {freshnessLabel(model.freshness.status)}
                  </span>
                  <a
                    href={model.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[10px] text-cyan-700 hover:text-cyan-800"
                  >
                    文档
                  </a>
                </div>

                <div className="flex items-baseline gap-3">
                  <div className="text-right">
                    <span className="text-[10px] text-gray-500">最高温</span>
                    <span className="ml-1 text-base font-bold text-gray-900">{formatMetric(model.daily?.temperature_2m_max)}°C</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-gray-500">到峰值</span>
                    <span className="ml-1 text-sm font-semibold text-gray-700">{formatSignedMetric(model.intradayPeak.current_to_peak_delta_c)}°C</span>
                  </div>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                <span><span className="text-gray-400">当前值:</span> <span className="font-medium text-gray-800">{formatMetric(model.current.temperature_2m)}°C</span></span>
                <span><span className="text-gray-400">峰值:</span> <span className="font-medium text-gray-800">{formatHourMinute(model.intradayPeak.peak_time)}</span></span>
                <span><span className="text-gray-400">有效:</span> <span className="font-medium text-gray-800">{formatHourMinute(model.freshness.latest_valid_time)}</span></span>
                <span><span className="text-gray-400">周期:</span> <span className="font-medium text-gray-800">{model.updateFrequencyHours}h</span></span>
                <span><span className="text-gray-400">时效:</span> <span className="font-medium text-gray-800">{formatMetric(model.freshness.latest_valid_age_hours, 1)}h</span></span>
              </div>

              <div className="mt-2 flex items-center gap-2">
                {model.nextHours.slice(0, 4).map((point) => (
                  <div key={`${model.modelKey}-${point.time}`} className="flex-1 rounded bg-gray-50 py-1.5 text-center">
                    <div className="text-[10px] text-gray-400">{formatHourMinute(point.time)}</div>
                    <div className="text-sm font-semibold text-gray-800">{formatMetric(point.temperature_2m)}°C</div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      <div className="mt-2 rounded-xl border border-gray-200 bg-white p-2.5 shadow-sm">
        <div className="mb-2 text-sm font-semibold text-gray-900">SAEZ 最近 6 条 METAR</div>
        <div className="space-y-1.5">
          {data.metarRows.map((row) => (
            <div key={row.observed_at_utc} className="flex items-center gap-3 rounded bg-gray-50 px-2 py-1.5">
              <span className="whitespace-nowrap text-[11px] text-gray-500">{row.observed_at_local.slice(5)}</span>
              <span className="whitespace-nowrap text-[11px] text-gray-500">{formatMetric(row.temp_c)}°C</span>
              <span className="font-mono text-xs text-gray-700">{row.raw_text}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
