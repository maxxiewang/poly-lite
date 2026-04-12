'use client'

import { useEffect, useState } from 'react'
import type { BeijingLlmAnalyzeResponse, BeijingNwpAnalysisResponse } from '../types'

type BeijingNwpAnalysisPanelProps = {
  data: NonNullable<BeijingNwpAnalysisResponse['data']>
  loading: boolean
  error: string | null
  llmData: BeijingLlmAnalyzeResponse['data'] | null
  llmLoading: boolean
  llmError: string | null
  onRefresh: () => void
  onRunLlm: () => void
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
  if (timePart) return timePart.slice(0, 5)
  const compactMatch = isoLike.match(/(\d{2})(\d{2})(\d{2})?$/)
  if (compactMatch) return `${compactMatch[1]}:${compactMatch[2]}`
  return isoLike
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

function llmActionTone(action: 'NO_LOW' | 'NO_HIGH' | 'SKIP' | undefined) {
  if (action === 'NO_LOW') return 'bg-emerald-100 text-emerald-700'
  if (action === 'NO_HIGH') return 'bg-rose-100 text-rose-700'
  return 'bg-amber-100 text-amber-700'
}

function llmActionLabel(action: 'NO_LOW' | 'NO_HIGH' | 'SKIP' | undefined) {
  if (action === 'NO_LOW') return '做空低温'
  if (action === 'NO_HIGH') return '做空高温'
  return '跳过'
}

function confidenceTone(level: 'low' | 'medium' | 'high') {
  if (level === 'high') return 'text-emerald-700'
  if (level === 'medium') return 'text-amber-700'
  return 'text-rose-700'
}

function confidenceLabel(level: 'low' | 'medium' | 'high') {
  if (level === 'high') return '高'
  if (level === 'medium') return '中'
  return '低'
}

function BeijingLocalTime({ isoString, timeZone }: { isoString: string; timeZone: string }) {
  const [timeStr, setTimeStr] = useState(() => formatLocalTime(isoString, timeZone))
  const [dateStr, setDateStr] = useState(() => formatLocalDate(isoString, timeZone))

  useEffect(() => {
    setTimeStr(formatLocalTime(isoString, timeZone))
    setDateStr(formatLocalDate(isoString, timeZone))

    const timer = setInterval(() => {
      const now = new Date().toISOString()
      setTimeStr(formatLocalTime(now, timeZone))
      setDateStr(formatLocalDate(now, timeZone))
    }, 1000)

    return () => clearInterval(timer)
  }, [isoString, timeZone])

  return (
    <div className="text-right">
      <div className="font-mono text-xl font-bold tracking-wide text-red-600">{timeStr}</div>
      <div className="text-[10px] text-gray-500">{dateStr}</div>
    </div>
  )
}

export function BeijingNwpAnalysisPanel({
  data,
  loading,
  error,
  llmData,
  llmLoading,
  llmError,
  onRefresh,
  onRunLlm,
  href,
}: BeijingNwpAnalysisPanelProps) {
  return (
    <div className="rounded-xl border border-red-200 bg-gradient-to-br from-red-50 via-white to-orange-50 px-3 py-3 shadow-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="px-1">
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-lg font-semibold text-gray-900 hover:text-red-700 hover:underline"
          >
            北京 ZBAA
          </a>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-gray-500">
            <span className="rounded bg-white/80 px-1.5 py-0.5">
              高温区间 {formatMetric(data.marketView.high_temp_range_low_c)}°C -{' '}
              {formatMetric(data.marketView.high_temp_range_high_c)}°C
            </span>
            <span className="rounded bg-white/80 px-1.5 py-0.5">
              分歧 {formatMetric(data.marketView.high_temp_spread_c)}°C
            </span>
            <span className="rounded bg-white/80 px-1.5 py-0.5">
              页面刷新{' '}
              {new Date(data.generatedAt).toLocaleTimeString('zh-CN', {
                hour12: false,
              })}
            </span>
          </div>
          <div className="mt-1 px-0.5 text-xs text-gray-600">{data.thesis}</div>
        </div>
        <div className="flex items-center gap-3">
          <BeijingLocalTime isoString={data.generatedAt} timeZone={data.timezone} />
          <button
            onClick={onRefresh}
            className="inline-flex items-center justify-center rounded-lg bg-red-500 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-600"
          >
            {loading ? '刷新中...' : '刷新'}
          </button>
        </div>
      </div>

      {error ? (
        <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{error}</div>
      ) : null}

      <div className="mt-2 rounded-xl border border-gray-200 bg-white p-2.5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-gray-900">ZBAA 6h LLM Action</div>
            <div className="mt-1 text-xs text-gray-500">METAR + CMA + GeoVis</div>
          </div>
          <button
            onClick={onRunLlm}
            className="inline-flex items-center justify-center rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-gray-800"
          >
            {llmLoading ? '分析中...' : llmData ? '重新分析' : '开始分析'}
          </button>
        </div>

        {llmError ? (
          <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">{llmError}</div>
        ) : null}

        {llmData ? (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded px-2 py-1 text-xs font-semibold ${llmActionTone(llmData.analysis.action)}`}>
                {llmActionLabel(llmData.analysis.action)}
              </span>
              <span className={`text-xs font-medium ${confidenceTone(llmData.analysis.chain_assessment.confidence)}`}>
                置信度 {confidenceLabel(llmData.analysis.chain_assessment.confidence)}
              </span>
              <span className="text-xs text-gray-500">
                {llmData.modelName} / {Math.round(llmData.durationMs)}ms
              </span>
            </div>

            <div className="text-sm text-gray-700">{llmData.analysis.chain_assessment.summary}</div>

            <div className="grid gap-2 md:grid-cols-2">
              <div className="rounded-lg bg-emerald-50 p-2">
                <div className="text-[11px] font-semibold text-emerald-700">支持信号</div>
                <div className="mt-1 text-xs text-emerald-900">
                  {llmData.analysis.supporting_evidence.length
                    ? llmData.analysis.supporting_evidence.slice(0, 3).join(' | ')
                    : '--'}
                </div>
              </div>
              <div className="rounded-lg bg-rose-50 p-2">
                <div className="text-[11px] font-semibold text-rose-700">打断风险</div>
                <div className="mt-1 text-xs text-rose-900">
                  {llmData.analysis.disruptive_evidence.length
                    ? llmData.analysis.disruptive_evidence.slice(0, 3).join(' | ')
                    : '--'}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-2 text-xs text-gray-500">点击“开始分析”后，这里会给出北京 ZBAA 的 6 小时 Action。</div>
        )}
      </div>

      <div className="mt-2 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="divide-y divide-gray-100">
          {data.geovisChinaSource ? (
            <section className="p-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <div className="text-sm font-semibold text-gray-900">{data.geovisChinaSource.label}</div>
                  <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700">
                    China Hourly
                  </span>
                </div>

                <div className="flex items-baseline gap-3">
                  <div className="text-right">
                    <span className="text-[10px] text-gray-500">当前值</span>
                    <span className="ml-1 text-base font-bold text-gray-900">
                      {formatMetric(data.geovisChinaSource.current?.temperature_2m)}°C
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-gray-500">最高温</span>
                    <span className="ml-1 text-sm font-semibold text-gray-700">
                      {formatMetric(data.geovisChinaSource.daily?.temperature_2m_max)}°C
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                <span>
                  <span className="text-gray-400">天气:</span>{' '}
                  <span className="font-medium text-gray-800">{data.geovisChinaSource.current?.weather || '--'}</span>
                </span>
                <span>
                  <span className="text-gray-400">露点:</span>{' '}
                  <span className="font-medium text-gray-800">
                    {formatMetric(data.geovisChinaSource.current?.dew_point_2m)}°C
                  </span>
                </span>
                <span>
                  <span className="text-gray-400">风:</span>{' '}
                  <span className="font-medium text-gray-800">
                    {formatMetric(data.geovisChinaSource.current?.wind_direction_10m, 0)}° /{' '}
                    {formatMetric(data.geovisChinaSource.current?.wind_speed_10m)}m/s
                  </span>
                </span>
                <span>
                  <span className="text-gray-400">云量:</span>{' '}
                  <span className="font-medium text-gray-800">
                    {formatMetric(data.geovisChinaSource.current?.cloud_cover, 0)}%
                  </span>
                </span>
                <span>
                  <span className="text-gray-400">降水:</span>{' '}
                  <span className="font-medium text-gray-800">
                    {formatMetric(data.geovisChinaSource.current?.precipitation_1h)}mm
                  </span>
                </span>
                <span>
                  <span className="text-gray-400">辐射:</span>{' '}
                  <span className="font-medium text-gray-800">
                    {formatMetric(data.geovisChinaSource.current?.radiation_wm2, 0)}W/m²
                  </span>
                </span>
                <span>
                  <span className="text-gray-400">峰值时刻:</span>{' '}
                  <span className="font-medium text-gray-800">{formatHourMinute(data.geovisChinaSource.daily?.peak_time)}</span>
                </span>
                <span>
                  <span className="text-gray-400">到峰值:</span>{' '}
                  <span className="font-medium text-gray-800">
                    {formatSignedMetric(data.geovisChinaSource.daily?.current_to_peak_delta_c)}°C
                  </span>
                </span>
              </div>

              <div className="mt-2 flex items-center gap-2">
                {data.geovisChinaSource.nextHours.slice(0, 6).map((point) => (
                  <div key={`geovis-${point.time}`} className="flex-1 rounded bg-gray-50 py-1.5 text-center">
                    <div className="text-[10px] text-gray-400">{formatHourMinute(point.time)}</div>
                    <div className="text-sm font-semibold text-gray-800">{formatMetric(point.temperature_2m)}°C</div>
                    <div className="text-[10px] text-gray-500">{point.weather || '--'}</div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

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
                    <span className="ml-1 text-base font-bold text-gray-900">
                      {formatMetric(model.daily?.temperature_2m_max)}°C
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-gray-500">到峰值</span>
                    <span className="ml-1 text-sm font-semibold text-gray-700">
                      {formatSignedMetric(model.intradayPeak.current_to_peak_delta_c)}°C
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                <span>
                  <span className="text-gray-400">当前值:</span>{' '}
                  <span className="font-medium text-gray-800">{formatMetric(model.current.temperature_2m)}°C</span>
                </span>
                <span>
                  <span className="text-gray-400">峰值时刻:</span>{' '}
                  <span className="font-medium text-gray-800">{formatHourMinute(model.intradayPeak.peak_time)}</span>
                </span>
                <span>
                  <span className="text-gray-400">有效:</span>{' '}
                  <span className="font-medium text-gray-800">{formatHourMinute(model.freshness.latest_valid_time)}</span>
                </span>
                <span>
                  <span className="text-gray-400">周期:</span>{' '}
                  <span className="font-medium text-gray-800">{model.updateFrequencyHours}h</span>
                </span>
                <span>
                  <span className="text-gray-400">时效:</span>{' '}
                  <span className="font-medium text-gray-800">
                    {formatMetric(model.freshness.latest_valid_age_hours, 1)}h
                  </span>
                </span>
              </div>

              <div className="mt-2 flex items-center gap-2">
                {model.nextHours.slice(0, 6).map((point) => (
                  <div key={`${model.modelKey}-${point.time}`} className="flex-1 rounded bg-gray-50 py-1.5 text-center">
                    <div className="text-[10px] text-gray-400">{formatHourMinute(point.time)}</div>
                    <div className="text-sm font-semibold text-gray-800">{formatMetric(point.temperature_2m)}°C</div>
                  </div>
                ))}
              </div>
            </section>
          ))}

          {data.supplementalModels.length ? (
            <section className="p-2.5">
              <div className="mb-2 flex items-center gap-2">
                <div className="text-sm font-semibold text-gray-900">亚洲增强参考</div>
                <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                  Frontend Only
                </span>
              </div>

              <div className="grid gap-2 md:grid-cols-2">
                {data.supplementalModels.map((model) => (
                  <div key={model.modelKey} className="rounded-lg border border-gray-200 bg-gray-50 p-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <div className="text-sm font-semibold text-gray-900">{model.modelLabel}</div>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${freshnessTone(model.freshness.status)}`}>
                          {freshnessLabel(model.freshness.status)}
                        </span>
                      </div>
                      <a
                        href={model.docsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] text-cyan-700 hover:text-cyan-800"
                      >
                        文档
                      </a>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                      <span>
                        <span className="text-gray-400">最高温:</span>{' '}
                        <span className="font-medium text-gray-800">{formatMetric(model.daily?.temperature_2m_max)}°C</span>
                      </span>
                      <span>
                        <span className="text-gray-400">到峰值:</span>{' '}
                        <span className="font-medium text-gray-800">
                          {formatSignedMetric(model.intradayPeak.current_to_peak_delta_c)}°C
                        </span>
                      </span>
                      <span>
                        <span className="text-gray-400">峰值时刻:</span>{' '}
                        <span className="font-medium text-gray-800">{formatHourMinute(model.intradayPeak.peak_time)}</span>
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-2">
                      {model.nextHours.slice(0, 6).map((point) => (
                        <div key={`${model.modelKey}-${point.time}`} className="flex-1 rounded bg-white py-1.5 text-center">
                          <div className="text-[10px] text-gray-400">{formatHourMinute(point.time)}</div>
                          <div className="text-sm font-semibold text-gray-800">{formatMetric(point.temperature_2m)}°C</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <div className="mt-2 rounded-xl border border-gray-200 bg-white p-2.5 shadow-sm">
        <div className="mb-2 text-sm font-semibold text-gray-900">ZBAA 最近 6 条 METAR</div>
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
