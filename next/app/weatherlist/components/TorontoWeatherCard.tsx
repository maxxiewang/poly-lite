'use client'

import { Sparkles, RefreshCw } from 'lucide-react'

import {
  buildTorontoObservationSummaryZh,
  buildTorontoReadableSummaryZh,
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
      subtitle="CYYZ 锚点 + 内陆站链 + 湖风切入监测"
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
        <div className="space-y-4">
          {(() => {
            const summary = buildTorontoReadableSummaryZh(data)
            const observationSummary = buildTorontoObservationSummaryZh(data)
            return (
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
                <div className="rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-cyan-50 p-4 xl:col-span-2">
                  <div className="text-sm font-semibold text-emerald-900">当前模型判断</div>
                  <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                  <div className="mt-2 text-sm leading-6 text-gray-700">{summary.targetLine}</div>
                  <div className="mt-2 text-sm leading-6 text-gray-700">{summary.modelLine}</div>
                  <div className="mt-2 text-sm leading-6 text-gray-700">{summary.contextLine}</div>
                </div>
                <div className="rounded-xl border border-sky-200 bg-gradient-to-r from-sky-50 to-white p-4">
                  <div className="text-sm font-semibold text-sky-900">观测源摘要</div>
                  <div className="mt-2 text-sm leading-6 text-gray-800">{observationSummary.headline}</div>
                  <div className="mt-2 text-sm leading-6 text-gray-700">{observationSummary.detail}</div>
                  <div className="mt-3 text-xs font-semibold text-gray-500">当前 ECCC 站点</div>
                  <div className="mt-1 break-words text-xs leading-5 text-gray-700">{observationSummary.ecccLine || '--'}</div>
                  <div className="mt-3 text-xs font-semibold text-gray-500">当前 METAR 锚点</div>
                  <div className="mt-1 break-words text-xs leading-5 text-gray-700">{observationSummary.metarLine || '--'}</div>
                </div>
              </div>
            )
          })()}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
              <div className="text-xs text-gray-500">结算锚点</div>
              <div className="mt-1 text-lg font-bold text-gray-900">{data.oracle.stationId}</div>
              <div className="mt-1 text-xs text-gray-500">{data.oracle.latestTime}</div>
            </div>
            <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-3">
              <div className="text-xs text-emerald-600">链路偏向</div>
              <div className="mt-1">
                <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${chainToneClass(data.oracle.citySpecificAnalysis.chainBias)}`}>
                  {data.oracle.citySpecificAnalysis.chainBias}
                </span>
                <div className="mt-2 text-xs text-emerald-700">{chainBiasZh(data.oracle.citySpecificAnalysis.chainBias)}</div>
              </div>
              <div className="mt-2 text-xs text-emerald-700">{data.oracle.citySpecificAnalysis.diagnosticLabel}</div>
            </div>
            <div className="rounded-lg border border-sky-100 bg-sky-50 p-3">
              <div className="text-xs text-sky-600">当前 / 已实现高点</div>
              <div className="mt-1 text-lg font-bold text-sky-700">
                {data.signalSummary.peak_window_projection.current_temp_c}°C / {data.signalSummary.peak_window_projection.current_max_so_far_c}°C
              </div>
              <div className="mt-1 text-xs text-sky-700">
                目标桶 {data.signalSummary.peak_window_projection.projected_target_bucket_low}°C 到 {data.signalSummary.peak_window_projection.projected_target_bucket_high}°C
              </div>
            </div>
            <div className="rounded-lg border border-violet-100 bg-violet-50 p-3">
              <div className="text-xs text-violet-600">湖风 / 分析状态</div>
              <div className="mt-1 text-lg font-bold text-violet-700">
                {data.oracle.facts.neighborStates.lakeBreezeSignalState.signal} / {data.oracle.dataSufficiency.analysis_allowed ? '可分析' : '受限'}
              </div>
              <div className="mt-1 text-xs text-violet-700">
                内陆 {data.oracle.dataSufficiency.active_inland_neighbor_count} | 湖岸 {data.oracle.dataSufficiency.active_lakeshore_neighbor_count}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="overflow-hidden rounded-lg border border-gray-200">
              <div className="border-b border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold text-gray-800">多伦多天气评分</div>
              <div className="space-y-3 p-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                  <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-3"><div className="text-xs text-emerald-600">延续分</div><div className="mt-1 text-2xl font-bold text-emerald-700">{data.signalSummary.weather_scores.continuation_score.toFixed(2)}</div></div>
                  <div className="rounded-lg border border-rose-100 bg-rose-50 p-3"><div className="text-xs text-rose-600">衰竭分</div><div className="mt-1 text-2xl font-bold text-rose-700">{data.signalSummary.weather_scores.exhaustion_score.toFixed(2)}</div></div>
                  <div className="rounded-lg border border-sky-100 bg-sky-50 p-3"><div className="text-xs text-sky-600">净优势</div><div className="mt-1 text-2xl font-bold text-sky-700">{data.signalSummary.weather_scores.net_edge_score.toFixed(2)}</div></div>
                  <div className="rounded-lg border border-violet-100 bg-violet-50 p-3"><div className="text-xs text-violet-600">模型信任度</div><div className="mt-1 text-2xl font-bold text-violet-700">{data.signalSummary.weather_scores.model_trust_score.toFixed(2)}</div></div>
                </div>
                <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><div className="mb-2 text-xs font-semibold text-gray-500">支持逻辑</div><div className="space-y-1 text-gray-700">{data.signalSummary.thesis.map((item) => <div key={item}>• {item}</div>)}</div></div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><div className="mb-2 text-xs font-semibold text-gray-500">失效条件</div><div className="space-y-1 text-gray-700">{data.signalSummary.invalidations.map((item) => <div key={item}>• {item}</div>)}</div></div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3"><div className="mb-2 text-xs font-semibold text-gray-500">城市特异信号</div><div className="space-y-1 text-sm text-gray-700">{data.oracle.citySpecificAnalysis.supportiveSignals.slice(0, 3).map((item) => <div key={item}>• {item}</div>)}{data.oracle.citySpecificAnalysis.disruptiveSignals.slice(0, 3).map((item) => <div key={item}>• {item}</div>)}</div></div>
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-gray-200">
              <div className="border-b border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold text-gray-800">湖风与峰值窗口</div>
              <div className="space-y-3 p-3">
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm text-gray-700 md:grid-cols-2">
                    <div className="flex items-center justify-between gap-3"><span className="text-gray-500">窗口状态</span><span className="font-mono text-gray-900">{data.oracle.analysisContext.window_status}</span></div>
                    <div className="flex items-center justify-between gap-3"><span className="text-gray-500">模型峰值时间</span><span className="font-mono text-gray-900">{formatTimeOnly(data.signalSummary.peak_window_projection.peak_anchor_time)}</span></div>
                    <div className="flex items-center justify-between gap-3"><span className="text-gray-500">距峰值时间</span><span className="font-mono text-gray-900">{data.signalSummary.peak_window_projection.hours_to_peak_anchor ?? '--'}h</span></div>
                    <div className="flex items-center justify-between gap-3"><span className="text-gray-500">模型一致性</span><span className="font-mono text-gray-900">{data.signalSummary.peak_window_projection.model_consensus_score ?? '--'}</span></div>
                    <div className="flex items-center justify-between gap-3"><span className="text-gray-500">剩余升温空间</span><span className="font-mono text-gray-900">{data.signalSummary.peak_window_projection.projected_additional_warming_low_c.toFixed(1)}°C 到 {data.signalSummary.peak_window_projection.projected_additional_warming_high_c.toFixed(1)}°C</span></div>
                    <div className="flex items-center justify-between gap-3"><span className="text-gray-500">峰值窗口</span><span className="font-mono text-gray-900">{formatTimeOnly(data.signalSummary.peak_window_projection.peak_window_start)} to {formatTimeOnly(data.signalSummary.peak_window_projection.peak_window_end)}</span></div>
                  </div>
                </div>
                {data.signalSummary.peak_window_projection.ensemble_members && data.signalSummary.peak_window_projection.ensemble_members.length > 0 ? (
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <div className="mb-2 text-xs font-semibold text-gray-500">多模型成员摘要</div>
                    <div className="space-y-2 text-xs text-gray-700">
                      {data.signalSummary.peak_window_projection.ensemble_members.map((member) => (
                        <div key={member.model_key} className="rounded-md border border-gray-200 bg-white px-3 py-2">
                          <div className="font-medium text-gray-900">{member.model_label}</div>
                          <div className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 md:grid-cols-3">
                            <div className="flex justify-between gap-2"><span className="text-gray-500">峰值时间</span><span className="font-mono">{formatTimeOnly(member.model_peak_time)}</span></div>
                            <div className="flex justify-between gap-2"><span className="text-gray-500">剩余时间</span><span className="font-mono">{member.time_to_model_peak ?? '--'}h</span></div>
                            <div className="flex justify-between gap-2"><span className="text-gray-500">剩余升温</span><span className="font-mono">{member.remaining_model_warming ?? '--'}°C</span></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">站点分组</div>
                  <div className="space-y-2 text-xs text-gray-700">
                    {data.chainGroups.map((group) => (
                      <div key={group.groupKey} className="rounded-md border border-gray-200 bg-white px-3 py-2">
                        <div className="flex items-center justify-between gap-3"><div className="font-medium text-gray-900">{group.groupLabel}</div><div className="text-gray-500">站点数={group.stationCount}</div></div>
                        <div className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 md:grid-cols-3">
                          <div className="flex justify-between gap-2"><span className="text-gray-500">Temp mean</span><span className="font-mono">{group.tempMean ?? '--'}°C</span></div>
                          <div className="flex justify-between gap-2"><span className="text-gray-500">Delta vs CYYZ</span><span className="font-mono">{group.tempDeltaVsAnchor ?? '--'}°C</span></div>
                          <div className="flex justify-between gap-2"><span className="text-gray-500">Trend 60m</span><span className="font-mono">{group.tempTrend60mMean ?? '--'}°C</span></div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
              <div className="text-sm font-semibold text-emerald-900">3 小时残差路径</div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                <div className="rounded-lg border border-emerald-100 bg-white p-3"><div className="text-xs text-gray-500">当前 bias</div><div className="mt-1 text-lg font-bold text-gray-900">{data.signalSummary.short_horizon_projection?.current_bias_c ?? '--'}°C</div></div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3"><div className="text-xs text-gray-500">+1h</div><div className="mt-1 text-lg font-bold text-gray-900">{data.signalSummary.short_horizon_projection?.predicted_temp_plus1h_c ?? '--'}°C</div></div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3"><div className="text-xs text-gray-500">+2h</div><div className="mt-1 text-lg font-bold text-gray-900">{data.signalSummary.short_horizon_projection?.predicted_temp_plus2h_c ?? '--'}°C</div></div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3"><div className="text-xs text-gray-500">+3h</div><div className="mt-1 text-lg font-bold text-gray-900">{data.signalSummary.short_horizon_projection?.predicted_temp_plus3h_c ?? '--'}°C</div></div>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 text-sm text-gray-700 md:grid-cols-2">
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div>模型: {data.oracle.facts.shortHorizonProjection?.source_model ?? '--'}</div>
                  <div className="mt-1">3h 追加升温: {data.oracle.facts.shortHorizonProjection?.predicted_additional_warming_3h_c ?? '--'}°C</div>
                  <div className="mt-1">预测峰值: {data.oracle.facts.shortHorizonProjection?.predicted_peak_temp_c ?? '--'}°C</div>
                  <div className="mt-1">目标桶: {data.oracle.facts.shortHorizonProjection?.projected_target_bucket_low ?? '--'}°C</div>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div>温度偏差: {data.oracle.facts.modelObservationAlignment?.temp_model_minus_obs ?? '--'}°C</div>
                  <div className="mt-1">露点偏差: {data.oracle.facts.modelObservationAlignment?.dewpoint_model_minus_obs ?? '--'}°C</div>
                  <div className="mt-1">风向差: {data.oracle.facts.modelObservationAlignment?.wind_dir_model_vs_obs_diff ?? '--'}°</div>
                  <div className="mt-1">风速偏差: {data.oracle.facts.modelObservationAlignment?.wind_speed_model_minus_obs ?? '--'}</div>
                </div>
              </div>
            </div>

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
              {llmError ? <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{llmError}</div> : null}
              {llmData ? (
                <div className="mt-3 space-y-3 text-sm">
                  <div className="rounded-lg border border-fuchsia-100 bg-white p-3"><div className="text-xs text-gray-500">结论</div><div className="mt-1 font-medium text-gray-900">{llmData.analysis.chain_assessment.summary}</div><div className="mt-2 text-xs text-gray-500">{llmData.analysis.trading_bias} / {tradingBiasZh(llmData.analysis.trading_bias)}</div></div>
                  {!llmData.analysis.analysis_allowed ? <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">当前不建议生产级判断：{llmData.analysis.blocking_reason || '数据或窗口受限'}</div> : null}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-fuchsia-100 bg-white p-3"><div className="mb-2 text-xs font-semibold text-gray-500">支持证据</div><div className="space-y-1 text-gray-700">{llmData.analysis.supporting_evidence.slice(0, 4).map((item) => <div key={item}>• {item}</div>)}</div></div>
                    <div className="rounded-lg border border-fuchsia-100 bg-white p-3"><div className="mb-2 text-xs font-semibold text-gray-500">破坏证据</div><div className="space-y-1 text-gray-700">{llmData.analysis.disruptive_evidence.slice(0, 4).map((item) => <div key={item}>• {item}</div>)}</div></div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 text-sm text-gray-600">这里会显示 DeepSeek 对 “HRDPS + bias 衰减路径” 的可信度裁决。</div>
              )}
            </div>
          </div>

          <AnchorMetarHistoryCard stationId="CYYZ" localDate={anchorMetarDate} rows={anchorMetarRows} />
        </div>
      ) : null}
    </WeatherCardShell>
  )
}
