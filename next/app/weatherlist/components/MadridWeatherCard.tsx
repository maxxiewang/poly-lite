'use client'

import { RefreshCw, Sparkles } from 'lucide-react'

import {
  buildMadridReadableSummary,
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
  return items.map((item) => <div key={item}>• {item}</div>)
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
        <div className="space-y-4">
          {(() => {
            const summary = buildMadridReadableSummary(data)
            return (
              <div className="rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-4">
                <div className="text-sm font-semibold text-amber-900">当前模型判断</div>
                <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                <div className="mt-2 text-sm leading-6 text-gray-700">{summary.targetLine}</div>
                <div className="mt-2 text-sm leading-6 text-gray-700">{summary.modelLine}</div>
                <div className="mt-2 text-sm leading-6 text-gray-700">{summary.contextLine}</div>
              </div>
            )
          })()}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
              <div className="text-xs text-gray-500">结算锚点</div>
              <div className="mt-1 text-lg font-bold text-gray-900">{data.oracle.stationId}</div>
              <div className="mt-1 text-xs text-gray-500">{data.oracle.latestTime}</div>
            </div>
            <div className="rounded-lg border border-amber-100 bg-amber-50 p-3">
              <div className="text-xs text-amber-600">链路偏向</div>
              <div className="mt-1">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${chainToneClass(
                    data.oracle.citySpecificAnalysis.chainBias,
                  )}`}
                >
                  {data.oracle.citySpecificAnalysis.chainBias}
                </span>
                <div className="mt-2 text-xs text-amber-700">{chainBiasZh(data.oracle.citySpecificAnalysis.chainBias)}</div>
              </div>
              <div className="mt-2 text-xs text-amber-700">{data.oracle.citySpecificAnalysis.diagnosticLabel}</div>
            </div>
            <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-3">
              <div className="text-xs text-emerald-600">当前 / 已实现高点</div>
              <div className="mt-1 text-lg font-bold text-emerald-700">
                {data.signalSummary.peak_window_projection.current_temp_c}°C /{' '}
                {data.signalSummary.peak_window_projection.current_max_so_far_c}°C
              </div>
              <div className="mt-1 text-xs text-emerald-700">
                目标桶 {data.signalSummary.peak_window_projection.projected_target_bucket_low}°C 到{' '}
                {data.signalSummary.peak_window_projection.projected_target_bucket_high}°C
              </div>
            </div>
            <div className="rounded-lg border border-violet-100 bg-violet-50 p-3">
              <div className="text-xs text-violet-600">站网 / 分析状态</div>
              <div className="mt-1 text-lg font-bold text-violet-700">
                {data.oracle.dataSufficiency.active_neighbor_count} /{' '}
                {data.oracle.dataSufficiency.analysis_allowed ? '可分析' : '受限'}
              </div>
              <div className="mt-1 text-xs text-violet-700">
                核心站组 {data.oracle.dataSufficiency.active_core_neighbor_count} | 山区{' '}
                {data.oracle.dataSufficiency.active_mountain_count}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="text-sm font-semibold text-gray-900">上风向与峰值窗口</div>
              <div className="mt-3 grid grid-cols-1 gap-3 text-sm text-gray-700 md:grid-cols-2">
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div>窗口状态：{data.oracle.analysisContext.window_status}</div>
                  <div className="mt-1">
                    模型峰值：{formatTimeOnlyInZone(data.oracle.facts.modelState?.model_peak_time, 'Europe/Madrid')}
                  </div>
                  <div className="mt-1">
                    距峰值：{data.signalSummary.peak_window_projection.hours_to_peak_anchor ?? '--'}h
                  </div>
                  <div className="mt-1">
                    一致性：{data.signalSummary.peak_window_projection.model_consensus_score ?? '--'}
                  </div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div>
                    升温空间：
                    {data.signalSummary.peak_window_projection.projected_additional_warming_low_c.toFixed(1)}°C 到{' '}
                    {data.signalSummary.peak_window_projection.projected_additional_warming_high_c.toFixed(1)}°C
                  </div>
                  <div className="mt-1">
                    峰值窗口：
                    {formatTimeOnlyInZone(data.signalSummary.peak_window_projection.peak_window_start, 'Europe/Madrid')} 到{' '}
                    {formatTimeOnlyInZone(data.signalSummary.peak_window_projection.peak_window_end, 'Europe/Madrid')}
                  </div>
                  <div className="mt-1">
                    标签：{describeMunichPeakTimingLabel(data.signalSummary.peak_window_projection.peak_timing_label)}
                  </div>
                  <div className="mt-1">
                    当前桶：{data.signalSummary.peak_window_projection.current_settlement_bucket_floor ?? '--'}°C
                  </div>
                </div>
              </div>

              {data.signalSummary.peak_window_projection.ensemble_members.length ? (
                <div className="mt-3 rounded-lg border border-gray-200 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">多模型成员摘要</div>
                  <div className="space-y-2 text-xs text-gray-700">
                    {data.signalSummary.peak_window_projection.ensemble_members.map((member) => (
                      <div key={member.model_key} className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
                        <div className="font-medium text-gray-900">{member.model_label}</div>
                        <div className="mt-1 grid grid-cols-1 gap-1 md:grid-cols-3">
                          <div>峰值：{formatTimeOnlyInZone(member.model_peak_time, 'Europe/Madrid')}</div>
                          <div>剩余时间：{member.time_to_model_peak ?? '--'}h</div>
                          <div>剩余升温：{member.remaining_model_warming ?? '--'}°C</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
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
                  {!llmData.analysis.analysis_allowed ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                      当前不建议生产级判断：{llmData.analysis.blocking_reason || '数据或窗口受限'}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
                      <div className="mb-2 text-xs font-semibold text-gray-500">支持证据</div>
                      <div className="space-y-1 text-gray-700">
                        {renderLines(llmData.analysis.supporting_evidence.slice(0, 4), '暂无明显支持证据')}
                      </div>
                    </div>
                    <div className="rounded-lg border border-fuchsia-100 bg-white p-3">
                      <div className="mb-2 text-xs font-semibold text-gray-500">破坏证据</div>
                      <div className="space-y-1 text-gray-700">
                        {renderLines(llmData.analysis.disruptive_evidence.slice(0, 4), '暂无明显破坏证据')}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 text-sm text-gray-600">这里会显示 DeepSeek 对 Madrid 升温链可信度的裁决。</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="text-sm font-semibold text-gray-900">支持与风险</div>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
                  <div className="mb-2 text-xs font-semibold text-gray-500">支持逻辑</div>
                  <div className="space-y-1">{renderLines(data.signalSummary.thesis, '暂无支持逻辑')}</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
                  <div className="mb-2 text-xs font-semibold text-gray-500">失效条件</div>
                  <div className="space-y-1">{renderLines(data.signalSummary.invalidations, '暂无失效条件')}</div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
                  <div className="mb-2 text-xs font-semibold text-gray-500">支撑信号</div>
                  <div className="space-y-1">
                    {renderLines(data.oracle.citySpecificAnalysis.supportiveSignals.slice(0, 4), '暂无明显支撑信号')}
                  </div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
                  <div className="mb-2 text-xs font-semibold text-gray-500">风险信号</div>
                  <div className="space-y-1">
                    {renderLines(data.oracle.citySpecificAnalysis.disruptiveSignals.slice(0, 4), '暂无明显风险信号')}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="text-sm font-semibold text-gray-900">上风向与站组概览</div>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3 text-sm text-gray-700">
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">主上风向</div>
                  <div>站点：{data.oracle.facts.neighborStates.primaryUpwindState.station_count}</div>
                  <div className="mt-1">60m 趋势：{data.oracle.facts.neighborStates.primaryUpwindState.temp_trend_60m_mean ?? '--'}°C</div>
                  <div className="mt-1">相对城区：{data.oracle.facts.neighborStates.primaryUpwindState.temp_delta_mean_vs_city ?? '--'}°C</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">次上风向</div>
                  <div>站点：{data.oracle.facts.neighborStates.secondaryUpwindState.station_count}</div>
                  <div className="mt-1">60m 趋势：{data.oracle.facts.neighborStates.secondaryUpwindState.temp_trend_60m_mean ?? '--'}°C</div>
                  <div className="mt-1">相对城区：{data.oracle.facts.neighborStates.secondaryUpwindState.temp_delta_mean_vs_city ?? '--'}°C</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">山区观察</div>
                  <div>站点：{data.oracle.facts.neighborStates.mountainState.station_count}</div>
                  <div className="mt-1">60m 趋势：{data.oracle.facts.neighborStates.mountainState.temp_trend_60m_mean ?? '--'}°C</div>
                  <div className="mt-1">温差：{data.oracle.facts.neighborStates.mountainState.temp_delta_mean_vs_city ?? '--'}°C</div>
                </div>
              </div>

              <div className="mt-3 rounded-lg border border-gray-200 bg-white p-3">
                <div className="mb-2 text-xs font-semibold text-gray-500">站组摘要</div>
                <div className="space-y-2 text-xs text-gray-700">
                  {data.chainGroups.map((group) => (
                    <div key={group.groupKey} className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="font-medium text-gray-900">{group.groupLabel}</div>
                        <div className="text-gray-500">站点数 {group.stationCount}</div>
                      </div>
                      <div className="mt-1 grid grid-cols-1 gap-1 md:grid-cols-3">
                        <div>平均温度：{group.tempMean ?? '--'}°C</div>
                        <div>相对锚点：{group.tempDeltaVsAnchor ?? '--'}°C</div>
                        <div>60m 趋势：{group.tempTrend60mMean ?? '--'}°C</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <AnchorMetarHistoryCard stationId="LEMD" localDate={anchorMetarDate} rows={anchorMetarRows} />
        </div>
      ) : null}
    </WeatherCardShell>
  )
}
