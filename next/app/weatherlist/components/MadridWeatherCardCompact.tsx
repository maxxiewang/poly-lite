'use client'

import { RefreshCw, Sparkles } from 'lucide-react'

import {
  chainBiasZh,
  chainToneClass,
  describeMunichPeakTimingLabel,
  formatTimeOnlyInZone,
  tradingBiasZh,
} from '../helpers'
import type { AnchorMetarRow, MadridLlmAnalyzeResponse, MadridWeatherResponse } from '../types'
import { AnchorMetarHistoryCard } from './AnchorMetarHistoryCard'
import { WeatherCardShell } from './WeatherCardShell'

type MadridWeatherCardProps = {
  expanded: boolean
  onToggle: () => void
  href: string
  localTime: string
  loading: boolean
  error: string | null
  data: MadridWeatherResponse['data'] | null
  llmLoading: boolean
  llmError: string | null
  llmData: MadridLlmAnalyzeResponse['data'] | null
  onRefresh: () => void
  onRunLlm: () => void
  anchorMetarDate?: string
  anchorMetarRows: AnchorMetarRow[]
}

function renderLines(items: string[], emptyText: string) {
  if (!items.length) return <div className="text-gray-500">{emptyText}</div>
  return items.map((item) => (
    <div key={item} className="flex gap-2">
      <span className="mt-1 h-1.5 w-1.5 rounded-full bg-current opacity-60" />
      <span>{item}</span>
    </div>
  ))
}

function formatMetric(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return '--'
  return value.toFixed(digits)
}

function formatSignedMetric(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return '--'
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}`
}

function statusLabel(status: 'supportive' | 'fragile' | 'neutral' | 'fading') {
  if (status === 'supportive') return '支持延续'
  if (status === 'fragile') return '脆弱延续'
  if (status === 'fading') return '正在衰减'
  return '中性观望'
}

function statusTone(status: 'supportive' | 'fragile' | 'neutral' | 'fading') {
  if (status === 'supportive') return 'bg-emerald-50 border-emerald-200 text-emerald-700'
  if (status === 'fragile') return 'bg-amber-50 border-amber-200 text-amber-700'
  if (status === 'fading') return 'bg-rose-50 border-rose-200 text-rose-700'
  return 'bg-gray-50 border-gray-200 text-gray-700'
}

function HorizonCard({
  label,
  temp,
  delta,
}: {
  label: string
  temp: number | null | undefined
  delta?: number | null | undefined
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-2 text-2xl font-bold text-gray-900">{formatMetric(temp)}°C</div>
      {delta !== undefined ? <div className="mt-1 text-sm text-gray-600">{formatSignedMetric(delta)}°C</div> : null}
    </div>
  )
}

export function MadridWeatherCard({
  expanded,
  onToggle,
  href,
  localTime,
  loading,
  error,
  data,
  llmLoading,
  llmError,
  llmData,
  onRefresh,
  onRunLlm,
  anchorMetarDate,
  anchorMetarRows,
}: MadridWeatherCardProps) {
  return (
    <WeatherCardShell
      expanded={expanded}
      onToggle={onToggle}
      href={href}
      title="马德里 Madrid"
      subtitle="LEMD 锚点 + 上风向输送 + 山区扰动监测"
      localTime={localTime}
      headerClassName="bg-gradient-to-r from-amber-500/5 to-orange-500/5"
      accentClassName="hover:text-amber-600"
      actions={
        <>
          <button
            onClick={(event) => {
              event.stopPropagation()
              onRunLlm()
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-fuchsia-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-fuchsia-700"
          >
            <Sparkles className={`h-4 w-4 ${llmLoading ? 'animate-pulse' : ''}`} />
            {llmLoading ? '分析中...' : llmData ? '重新分析' : 'LLM 分析'}
          </button>
          <button
            onClick={(event) => {
              event.stopPropagation()
              onRefresh()
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-600"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </>
      }
    >
      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      ) : loading && !data ? (
        <div className="text-sm text-gray-500">正在加载马德里天气研究数据...</div>
      ) : data ? (
        (() => {
          const projection = data.signalSummary.peak_window_projection
          const model = data.oracle.facts.modelState
          const modelAlignment = data.oracle.facts.modelObservationAlignment
          const currentModelTemp = model?.model_temp_now ?? projection.current_temp_c
          const plus3hDelta =
            model?.model_temp_plus3h !== null &&
            model?.model_temp_plus3h !== undefined &&
            currentModelTemp !== null &&
            currentModelTemp !== undefined
              ? model.model_temp_plus3h - currentModelTemp
              : null
          const ensembleMembers = projection.ensemble_members ?? model?.ensemble_members ?? []

          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="text-xs text-gray-500">链路偏向</div>
                  <div className="mt-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${chainToneClass(
                        data.oracle.citySpecificAnalysis.chainBias,
                      )}`}
                    >
                      {data.oracle.citySpecificAnalysis.chainBias}
                    </span>
                  </div>
                  <div className="mt-2 text-xs text-gray-700">{chainBiasZh(data.oracle.citySpecificAnalysis.chainBias)}</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="text-xs text-gray-500">当前 / 已实现高点</div>
                  <div className="mt-2 text-lg font-bold text-gray-900">
                    {formatMetric(projection.current_temp_c)}°C / {formatMetric(projection.current_max_so_far_c)}°C
                  </div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="text-xs text-gray-500">目标档位</div>
                  <div className="mt-2 text-lg font-bold text-gray-900">
                    {projection.projected_target_bucket_low}°C - {projection.projected_target_bucket_high}°C
                  </div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="text-xs text-gray-500">峰值窗口</div>
                  <div className="mt-2 text-sm font-medium text-gray-900">
                    {formatTimeOnlyInZone(projection.peak_window_start, 'Europe/Madrid')} -{' '}
                    {formatTimeOnlyInZone(projection.peak_window_end, 'Europe/Madrid')}
                  </div>
                  <div className="mt-1 text-xs text-gray-600">
                    {describeMunichPeakTimingLabel(projection.peak_timing_label)}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-gray-900">未来三小时路径</div>
                    <div className="mt-1 text-xs text-gray-500">展示主模型当前到未来 3 小时的温度路径</div>
                  </div>
                  <div className="text-xs text-gray-500">
                    峰值 {formatTimeOnlyInZone(model?.model_peak_time, 'Europe/Madrid')} / {projection.hours_to_peak_anchor ?? '--'}h
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
                  <HorizonCard label="当前" temp={currentModelTemp} delta={modelAlignment?.temp_model_minus_obs ?? null} />
                  <HorizonCard label="+1 小时" temp={model?.model_temp_plus1h} delta={model?.model_temp_trend_1h} />
                  <HorizonCard label="+2 小时" temp={model?.model_temp_plus2h} delta={model?.model_temp_trend_2h} />
                  <HorizonCard label="+3 小时" temp={model?.model_temp_plus3h} delta={plus3hDelta} />
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">额外升温空间</div>
                    <div className="mt-1 font-medium text-gray-900">
                      {formatMetric(projection.projected_additional_warming_low_c)}°C 到 {formatMetric(projection.projected_additional_warming_high_c)}°C
                    </div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">模型与实况偏差</div>
                    <div className="mt-1 font-medium text-gray-900">
                      温度 {formatSignedMetric(modelAlignment?.temp_model_minus_obs)}°C
                    </div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">观测网络</div>
                    <div className="mt-1 font-medium text-gray-900">
                      邻站 {data.oracle.dataSufficiency.active_neighbor_count} / 山区 {data.oracle.dataSufficiency.active_mountain_count}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-amber-900">NWP 路径面板</div>
                    <div className="mt-1 text-xs text-gray-500">优先展示外部数值天气预报的短时路径、峰值时间、剩余升温和短时趋势</div>
                  </div>
                  <div className="text-xs text-gray-500">
                    共识 {projection.model_consensus_score ?? model?.model_consensus_score ?? '--'} / 成员 {ensembleMembers.length || (model ? 1 : 0)}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
                  <HorizonCard label="NWP 当前" temp={model?.model_temp_now} />
                  <HorizonCard label="NWP +1 小时" temp={model?.model_temp_plus1h} />
                  <HorizonCard label="NWP +2 小时" temp={model?.model_temp_plus2h} />
                  <HorizonCard label="NWP +3 小时" temp={model?.model_temp_plus3h} />
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">主模型</div>
                    <div className="mt-1 font-medium text-gray-900">{model?.model_label ?? '--'}</div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">模型峰值时间</div>
                    <div className="mt-1 font-medium text-gray-900">{formatTimeOnlyInZone(model?.model_peak_time, 'Europe/Madrid')}</div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">剩余升温空间</div>
                    <div className="mt-1 font-medium text-gray-900">{formatMetric(model?.remaining_model_warming)}°C</div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">短时趋势</div>
                    <div className="mt-1 font-medium text-gray-900">
                      1h {formatSignedMetric(model?.model_temp_trend_1h)}°C / 2h {formatSignedMetric(model?.model_temp_trend_2h)}°C
                    </div>
                  </div>
                </div>

                <div className="mt-4 rounded-lg border border-amber-100 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">NWP 成员摘要</div>
                  <div className="space-y-2 text-sm text-gray-700">
                    {(ensembleMembers.length ? ensembleMembers : model ? [model] : []).map((member) => (
                      <div key={member.model_key} className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="font-medium text-gray-900">{member.model_label}</div>
                          <div className="text-xs text-gray-500">{member.model_provider}</div>
                        </div>
                        <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-4">
                          <div>峰值 {formatTimeOnlyInZone(member.model_peak_time, 'Europe/Madrid')}</div>
                          <div>剩余 {formatMetric(member.remaining_model_warming)}°C</div>
                          <div>1h 趋势 {formatSignedMetric(member.model_temp_trend_1h)}°C</div>
                          <div>2h 趋势 {formatSignedMetric(member.model_temp_trend_2h)}°C</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4">
                <div className="rounded-lg border border-fuchsia-200 bg-fuchsia-50/60 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-sm font-semibold text-fuchsia-900">LLM 裁决</div>
                    <button
                      onClick={onRunLlm}
                      className="inline-flex items-center gap-2 rounded-lg bg-fuchsia-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-fuchsia-700"
                    >
                      <Sparkles className={`h-4 w-4 ${llmLoading ? 'animate-pulse' : ''}`} />
                      {llmLoading ? '分析中...' : llmData ? '重新分析' : '开始分析'}
                    </button>
                  </div>
                  {llmError ? (
                    <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                      {llmError}
                    </div>
                  ) : null}
                  {llmData ? (
                    <div className="mt-3 space-y-3 text-sm">
                      <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
                        <div className="text-xs text-gray-500">结论</div>
                        <div className="mt-1 font-medium text-gray-900">{llmData.analysis.chain_assessment.summary}</div>
                        <div className="mt-2 text-xs text-gray-500">
                          {llmData.analysis.trading_bias} / {tradingBiasZh(llmData.analysis.trading_bias)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="text-xs font-semibold text-gray-500">三小时升温链判断</div>
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${statusTone(
                              llmData.analysis.three_hour_chain.status,
                            )}`}
                          >
                            {statusLabel(llmData.analysis.three_hour_chain.status)}
                          </span>
                        </div>
                        <div className="mt-2 font-medium text-gray-900">{llmData.analysis.three_hour_chain.summary}</div>
                        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                          <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-gray-700">
                            <div className="text-xs font-semibold text-gray-500">主要驱动</div>
                            <div className="mt-1">{llmData.analysis.three_hour_chain.main_driver}</div>
                          </div>
                          <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-gray-700">
                            <div className="text-xs font-semibold text-gray-500">主要风险</div>
                            <div className="mt-1">{llmData.analysis.three_hour_chain.main_risk}</div>
                          </div>
                        </div>
                        <div className="mt-3 rounded-lg border border-gray-100 bg-gray-50 p-3 text-gray-700">
                          <div className="mb-2 text-xs font-semibold text-gray-500">路径说明</div>
                          <div className="space-y-2">
                            {renderLines(llmData.analysis.three_hour_chain.expected_temp_path, '暂无路径说明')}
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="rounded-lg border border-fuchsia-100 bg-white p-3 text-gray-700">
                          <div className="mb-2 text-xs font-semibold text-gray-500">支持证据</div>
                          <div className="space-y-2">
                            {renderLines(llmData.analysis.supporting_evidence.slice(0, 3), '暂无明显支持证据')}
                          </div>
                        </div>
                        <div className="rounded-lg border border-fuchsia-100 bg-white p-3 text-gray-700">
                          <div className="mb-2 text-xs font-semibold text-gray-500">破坏证据</div>
                          <div className="space-y-2">
                            {renderLines(llmData.analysis.disruptive_evidence.slice(0, 3), '暂无明显破坏证据')}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 text-sm text-gray-600">这里会显示模型对马德里未来三小时升温链的结构化裁决。</div>
                  )}
                </div>
              </div>

              <AnchorMetarHistoryCard stationId="LEMD" localDate={anchorMetarDate} rows={anchorMetarRows} />
            </div>
          )
        })()
      ) : null}
    </WeatherCardShell>
  )
}
