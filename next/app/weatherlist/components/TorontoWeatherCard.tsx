'use client'

import { RefreshCw, Sparkles } from 'lucide-react'

import {
  chainBiasZh,
  chainToneClass,
  formatTimeOnly,
  tradingBiasZh,
} from '../helpers'
import type { AnchorMetarRow, TorontoLlmAnalyzeResponse, TorontoWeatherResponse } from '../types'
import { AnchorMetarHistoryCard } from './AnchorMetarHistoryCard'
import { WeatherCardShell } from './WeatherCardShell'

type TorontoWeatherCardProps = {
  expanded: boolean
  onToggle: () => void
  href: string
  localTime: string
  loading: boolean
  error: string | null
  data: TorontoWeatherResponse['data'] | null
  llmLoading: boolean
  llmError: string | null
  llmData: TorontoLlmAnalyzeResponse['data'] | null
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
}: {
  label: string
  temp: number | null | undefined
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-2 text-2xl font-bold text-gray-900">{formatMetric(temp)}°C</div>
    </div>
  )
}

export function TorontoWeatherCard({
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
}: TorontoWeatherCardProps) {
  return (
    <WeatherCardShell
      expanded={expanded}
      onToggle={onToggle}
      href={href}
      title="多伦多 Toronto"
      subtitle="CYYZ 锚点 + 内陆升温背景 + 湖风切入监测"
      localTime={localTime}
      headerClassName="bg-gradient-to-r from-emerald-500/5 to-cyan-500/5"
      accentClassName="hover:text-emerald-600"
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
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-600"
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
        <div className="text-sm text-gray-500">正在加载多伦多天气研究数据...</div>
      ) : data ? (
        (() => {
          const projection = data.signalSummary.peak_window_projection
          const short = data.signalSummary.short_horizon_projection
          const model = data.oracle.facts.modelState
          const modelAlignment = data.oracle.facts.modelObservationAlignment
          const ensembleMembers = projection.ensemble_members ?? []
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
                  <div className="text-xs text-gray-500">湖风 / 分析状态</div>
                  <div className="mt-2 text-lg font-bold text-gray-900">
                    {data.oracle.facts.neighborStates.lakeBreezeSignalState.signal} /{' '}
                    {data.oracle.dataSufficiency.analysis_allowed ? '可分析' : '受限'}
                  </div>
                  <div className="mt-1 text-xs text-gray-600">
                    内陆 {data.oracle.dataSufficiency.active_inland_neighbor_count} / 湖岸 {data.oracle.dataSufficiency.active_lakeshore_neighbor_count}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-gray-900">未来三小时路径</div>
                    <div className="mt-1 text-xs text-gray-500">展示 bias 修正后的短时路径与当前对齐情况</div>
                  </div>
                  <div className="text-xs text-gray-500">
                    峰值 {formatTimeOnly(projection.peak_anchor_time)} / {projection.hours_to_peak_anchor ?? '--'}h
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
                  <HorizonCard label="当前" temp={short?.current_obs_temp_c ?? projection.current_temp_c} />
                  <HorizonCard label="+1 小时" temp={short?.predicted_temp_plus1h_c} />
                  <HorizonCard label="+2 小时" temp={short?.predicted_temp_plus2h_c} />
                  <HorizonCard label="+3 小时" temp={short?.predicted_temp_plus3h_c} />
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">3h 追加升温</div>
                    <div className="mt-1 font-medium text-gray-900">
                      {formatMetric(short?.predicted_additional_warming_3h_c)}°C
                    </div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">模型与实况偏差</div>
                    <div className="mt-1 font-medium text-gray-900">
                      温度 {formatSignedMetric(modelAlignment?.temp_model_minus_obs)}°C
                    </div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">模型信任度</div>
                    <div className="mt-1 font-medium text-gray-900">
                      {formatMetric(data.signalSummary.weather_scores.model_trust_score, 2)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-cyan-200 bg-cyan-50/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-cyan-900">NWP 路径面板</div>
                    <div className="mt-1 text-xs text-gray-500">优先展示外部数值天气预报的短时温度路径、峰值时间和剩余升温空间</div>
                  </div>
                  <div className="text-xs text-gray-500">
                    共识 {projection.model_consensus_score ?? '--'} / 成员 {ensembleMembers.length || (model ? 1 : 0)}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
                  <HorizonCard label="NWP 当前" temp={model?.model_temp_now} />
                  <HorizonCard label="NWP +1 小时" temp={model?.model_temp_plus1h ?? short?.predicted_temp_plus1h_c} />
                  <HorizonCard label="NWP +2 小时" temp={model?.model_temp_plus2h ?? short?.predicted_temp_plus2h_c} />
                  <HorizonCard label="NWP +3 小时" temp={model?.model_temp_plus3h ?? short?.predicted_temp_plus3h_c} />
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">主模型</div>
                    <div className="mt-1 font-medium text-gray-900">{model?.model_label ?? short?.source_model ?? '--'}</div>
                  </div>
                  <div className="rounded-lg border border-white bg-white p-3 text-sm text-gray-700">
                    <div className="text-xs text-gray-500">模型峰值时间</div>
                    <div className="mt-1 font-medium text-gray-900">{formatTimeOnly(model?.model_peak_time)}</div>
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

                <div className="mt-4 rounded-lg border border-cyan-100 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">NWP 成员摘要</div>
                  <div className="space-y-2 text-sm text-gray-700">
                    {(ensembleMembers.length ? ensembleMembers : model ? [model] : []).map((member) => (
                      <div key={member.model_key} className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="font-medium text-gray-900">{member.model_label}</div>
                          <div className="text-xs text-gray-500">{member.model_provider}</div>
                        </div>
                        <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-4">
                          <div>峰值 {formatTimeOnly(member.model_peak_time)}</div>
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
                              llmData.analysis.short_horizon_chain.status,
                            )}`}
                          >
                            {statusLabel(llmData.analysis.short_horizon_chain.status)}
                          </span>
                        </div>
                        <div className="mt-2 font-medium text-gray-900">{llmData.analysis.short_horizon_chain.summary}</div>
                        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                          <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-gray-700">
                            <div className="text-xs font-semibold text-gray-500">主要驱动</div>
                            <div className="mt-1">{llmData.analysis.short_horizon_chain.main_driver}</div>
                          </div>
                          <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-gray-700">
                            <div className="text-xs font-semibold text-gray-500">主要风险</div>
                            <div className="mt-1">{llmData.analysis.short_horizon_chain.main_risk}</div>
                          </div>
                        </div>
                        <div className="mt-3 rounded-lg border border-gray-100 bg-gray-50 p-3 text-gray-700">
                          <div className="mb-2 text-xs font-semibold text-gray-500">路径说明</div>
                          <div className="space-y-2">
                            {renderLines(llmData.analysis.short_horizon_chain.expected_temp_path, '暂无路径说明')}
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
                    <div className="mt-3 text-sm text-gray-600">这里会显示模型对多伦多未来三小时升温链的结构化裁决。</div>
                  )}
                </div>
              </div>

              <AnchorMetarHistoryCard stationId="CYYZ" localDate={anchorMetarDate} rows={anchorMetarRows} />
            </div>
          )
        })()
      ) : null}
    </WeatherCardShell>
  )
}
