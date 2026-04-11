'use client'

import type { ReactNode } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'

import {
  buildReadableSummary,
  chengduConfidenceLabel,
  chengduDirectionLabel,
  chengduPeakTimingLabel,
  chengduWindowLabel,
  directionToneClass,
  formatTimeOnly,
} from '../helpers'
import type { AnchorMetarRow, ChengduLlmAnalyzeResponse, ChengduWeatherResponse } from '../types'
import { AnchorMetarHistoryCard } from './AnchorMetarHistoryCard'
import { WeatherCardShell } from './WeatherCardShell'
import { WeatherLlmVerdictPanel } from './WeatherLlmVerdictPanel'

type ChengduWeatherCardProps = {
  expanded: boolean
  onToggle: () => void
  href: string
  loading: boolean
  error: string | null
  data: ChengduWeatherResponse['data'] | null
  task: ChengduWeatherResponse['collectionTask'] | null
  llmLoading: boolean
  llmError: string | null
  llmData: ChengduLlmAnalyzeResponse['data'] | null
  collectionAction: ReactNode
  onRefresh: () => void
  onRunLlm: () => void
  anchorMetarDate?: string
  anchorMetarRows: AnchorMetarRow[]
}

function renderLines(items: string[], emptyText: string) {
  if (!items.length) return <div className="text-gray-500">{emptyText}</div>
  return items.map((item) => <div key={item}>• {item}</div>)
}

export function ChengduWeatherCard({
  expanded,
  onToggle,
  href,
  loading,
  error,
  data,
  task,
  llmLoading,
  llmError,
  llmData,
  collectionAction,
  onRefresh,
  onRunLlm,
  anchorMetarDate,
  anchorMetarRows,
}: ChengduWeatherCardProps) {
  return (
    <WeatherCardShell
      expanded={expanded}
      onToggle={onToggle}
      href={href}
      title="成都 Chengdu"
      subtitle="ZUUU 锚点 + 区域传播链 + 3 小时残差路径"
      headerClassName="bg-gradient-to-r from-orange-500/5 to-amber-500/5"
      accentClassName="hover:text-orange-600"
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
          {collectionAction}
          <button
            onClick={(event) => {
              event.stopPropagation()
              onRefresh()
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-orange-600"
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
        <div className="text-sm text-gray-500">正在加载成都天气研究数据...</div>
      ) : data ? (
        <div className="space-y-4">
          {(() => {
            const summary = buildReadableSummary(data)
            return (
              <div className="rounded-xl border border-orange-200 bg-gradient-to-r from-orange-50 to-amber-50 p-4">
                <div className="text-sm font-semibold text-orange-900">当前模型判断</div>
                <div className="mt-2 text-base font-medium text-gray-900">{summary.headline}</div>
                <div className="mt-2 text-sm leading-6 text-gray-700">{summary.targetLine}</div>
                <div className="mt-2 text-sm leading-6 text-gray-700">{summary.modelLine}</div>
              </div>
            )
          })()}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <div className="rounded-lg border border-violet-100 bg-violet-50 p-3">
              <div className="text-xs text-violet-600">采集状态</div>
              <div className="mt-1 text-lg font-bold text-violet-700">{task?.enabled === 1 ? '已开启' : '已关闭'}</div>
              <div className="mt-1 text-xs text-violet-600">窗口内每 {task?.interval_minutes ?? '--'} 分钟自动分析</div>
            </div>
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
              <div className="text-xs text-gray-500">结算锚点</div>
              <div className="mt-1 text-lg font-bold text-gray-900">{data.marketContext.stationId}</div>
              <div className="mt-1 text-xs text-gray-500">
                {data.metar.obsTime ? new Date(data.metar.obsTime).toLocaleString('zh-CN') : '--'}
              </div>
            </div>
            <div className="rounded-lg border border-orange-100 bg-orange-50 p-3">
              <div className="text-xs text-orange-600">METAR 温度</div>
              <div className="mt-1 text-2xl font-bold text-orange-700">{data.metar.tempC ?? '--'}°C</div>
              <div className="mt-1 text-xs text-orange-600">
                露点 {data.metar.dewpointC ?? '--'}°C | 温差 {data.metar.spreadC ?? '--'}°C
              </div>
            </div>
            <div className="rounded-lg border border-teal-100 bg-teal-50 p-3">
              <div className="text-xs text-teal-600">最佳代理</div>
              <div className="mt-1 text-lg font-bold text-teal-700">{data.bestProxy?.proxy || '暂无'}</div>
              <div className="mt-1 text-xs text-teal-600">
                温度偏差 {data.bestProxy?.tempBiasC ?? '--'}°C | 风向差 {data.bestProxy?.windDirDiffDeg ?? '--'}°
              </div>
            </div>
            <div className="rounded-lg border border-blue-100 bg-blue-50 p-3">
              <div className="text-xs text-blue-600">研究备注</div>
              <div className="mt-1 text-sm leading-5 text-blue-800">{data.marketContext.strategyNote}</div>
            </div>
          </div>

          {task ? (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-600">
              上次采集：{task.last_collected_at || '--'} | 状态：{task.last_status || '--'}
              {task.last_error ? ` | 错误：${task.last_error}` : ''}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
              <div className="text-sm font-semibold text-emerald-900">3 小时残差路径</div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div className="text-xs text-gray-500">当前 bias</div>
                  <div className="mt-1 text-lg font-bold text-gray-900">{data.shortHorizonProjection?.current_bias_c ?? '--'}°C</div>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div className="text-xs text-gray-500">+1h</div>
                  <div className="mt-1 text-lg font-bold text-gray-900">{data.shortHorizonProjection?.predicted_temp_plus1h_c ?? '--'}°C</div>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div className="text-xs text-gray-500">+2h</div>
                  <div className="mt-1 text-lg font-bold text-gray-900">{data.shortHorizonProjection?.predicted_temp_plus2h_c ?? '--'}°C</div>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div className="text-xs text-gray-500">+3h</div>
                  <div className="mt-1 text-lg font-bold text-gray-900">{data.shortHorizonProjection?.predicted_temp_plus3h_c ?? '--'}°C</div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 text-sm text-gray-700 md:grid-cols-2">
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div>模型：{data.shortHorizonProjection?.source_model ?? '--'}</div>
                  <div className="mt-1">3h 追加升温：{data.shortHorizonProjection?.predicted_additional_warming_3h_c ?? '--'}°C</div>
                  <div className="mt-1">预测峰值：{data.shortHorizonProjection?.predicted_peak_temp_c ?? '--'}°C</div>
                  <div className="mt-1">
                    目标桶：{data.shortHorizonProjection?.projected_target_bucket_low ?? '--'}°C 到{' '}
                    {data.shortHorizonProjection?.projected_target_bucket_high ?? '--'}°C
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div>温度偏差：{data.modelObservationAlignment?.temp_model_minus_obs ?? '--'}°C</div>
                  <div className="mt-1">露点偏差：{data.modelObservationAlignment?.dewpoint_model_minus_obs ?? '--'}°C</div>
                  <div className="mt-1">风向差：{data.modelObservationAlignment?.wind_dir_model_vs_obs_diff ?? '--'}°</div>
                  <div className="mt-1">风速偏差：{data.modelObservationAlignment?.wind_speed_model_minus_obs ?? '--'}</div>
                </div>
              </div>
            </div>

            <WeatherLlmVerdictPanel
              title="Chengdu LLM 裁决"
              description="基于成都专用 prompt 和事实包，对 ZUUU 未来 1 到 3 小时升温链做解释性裁决。"
              loading={llmLoading}
              error={llmError}
              data={llmData || null}
              onRun={onRunLlm}
              emptyText="这里会显示 DeepSeek 对成都升温链和数值路径可信度的裁决。"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="text-sm font-semibold text-gray-900">核心预测</div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${directionToneClass(
                    data.projection.directionLabel,
                  )}`}
                >
                  {chengduDirectionLabel(data.projection.directionLabel)}
                </span>
                <span className="text-sm text-gray-600">置信度 {chengduConfidenceLabel(data.projection.confidenceLabel)}</span>
                <span className="text-sm text-gray-500">{chengduWindowLabel(data.chainAnalysis.windowStatus)}</span>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-orange-100 bg-white p-3">
                  <div className="text-xs text-orange-600">当前 / 已实现高点</div>
                  <div className="mt-1 text-2xl font-bold text-orange-700">
                    {data.projection.currentTempC ?? '--'}°C / {data.projection.currentMaxSoFarC ?? '--'}°C
                  </div>
                </div>
                <div className="rounded-lg border border-sky-100 bg-white p-3">
                  <div className="text-xs text-sky-600">预计还能升温</div>
                  <div className="mt-1 text-2xl font-bold text-sky-700">
                    {data.projection.projectedAdditionalWarmingLowC.toFixed(1)}°C 到 {data.projection.projectedAdditionalWarmingHighC.toFixed(1)}°C
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-white p-3">
                  <div className="text-xs text-emerald-600">目标桶</div>
                  <div className="mt-1 text-2xl font-bold text-emerald-700">
                    {data.projection.projectedTargetBucketLow ?? '--'}°C 到 {data.projection.projectedTargetBucketHigh ?? '--'}°C
                  </div>
                </div>
                <div className="rounded-lg border border-violet-100 bg-white p-3">
                  <div className="text-xs text-violet-600">峰值时段</div>
                  <div className="mt-1 text-lg font-bold text-violet-700">
                    {data.model ? chengduPeakTimingLabel(data.model.peakTimingLabel) : '--'}
                  </div>
                  <div className="mt-1 text-xs text-violet-600">
                    {data.model ? `${formatTimeOnly(data.model.modelPeakWindowStart)} 到 ${formatTimeOnly(data.model.modelPeakWindowEnd)}` : '--'}
                  </div>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
                  <div className="mb-2 text-xs font-semibold text-gray-500">支持逻辑</div>
                  <div className="space-y-1">{renderLines(data.projection.thesis, '暂无支持逻辑')}</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700">
                  <div className="mb-2 text-xs font-semibold text-gray-500">失效条件</div>
                  <div className="space-y-1">{renderLines(data.projection.invalidations, '暂无失效条件')}</div>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="text-sm font-semibold text-gray-900">研究参考</div>

              <div className="mt-3 space-y-2 text-xs text-gray-700">
                {data.chainGroups.map((group) => (
                  <div key={group.groupKey} className="rounded-md border border-gray-200 bg-white px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="font-medium text-gray-900">{group.groupLabel}</div>
                      <div className="text-gray-500">samples {group.sampleCount}</div>
                    </div>
                    <div className="mt-1 grid grid-cols-1 gap-1 md:grid-cols-3">
                      <div>温度：{group.tempNow ?? '--'}°C</div>
                      <div>60m 趋势：{group.tempTrend60m ?? '--'}°C</div>
                      <div>相对锚点：{group.tempDeltaVsAnchor ?? '--'}°C</div>
                    </div>
                  </div>
                ))}
              </div>

              {data.model ? (
                <div className="mt-3 rounded-lg border border-gray-200 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">模型峰值窗口</div>
                  <div className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm text-gray-700 md:grid-cols-2">
                    <div>模型：{data.model.modelLabel}</div>
                    <div>共识峰值：{formatTimeOnly(data.model.modelPeakTime)}</div>
                    <div>峰值窗口：{formatTimeOnly(data.model.modelPeakWindowStart)} 到 {formatTimeOnly(data.model.modelPeakWindowEnd)}</div>
                    <div>标签：{chengduPeakTimingLabel(data.model.peakTimingLabel)}</div>
                  </div>
                </div>
              ) : null}

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 text-sm text-gray-700">
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">支持信号</div>
                  <div className="space-y-1">
                    {renderLines(data.chainAnalysis.supportiveSignals.slice(0, 4), '暂无明显支持信号')}
                  </div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div className="mb-2 text-xs font-semibold text-gray-500">破坏信号</div>
                  <div className="space-y-1">
                    {renderLines(data.chainAnalysis.disruptiveSignals.slice(0, 4), '暂无明显破坏信号')}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <AnchorMetarHistoryCard stationId="ZUUU" localDate={anchorMetarDate} rows={anchorMetarRows} />
        </div>
      ) : null}
    </WeatherCardShell>
  )
}
