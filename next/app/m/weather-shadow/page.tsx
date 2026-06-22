'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, CheckCircle2, ExternalLink, RefreshCw, Tag, XCircle } from 'lucide-react'

type ShadowStatusResponse = {
  success: boolean
  status?: {
    enabled: boolean
    lastHeartbeatAt: string | null
    lastError: string | null
    details?: {
      wsStatus: string
      lastWsMessageAt: string | null
      discoveredCityCount: number
      discoveredGroupCount: number
      subscribedAssetCount: number
      evaluatedPairCount: number
      armedPairCount: number
      signalCount: number
      topRejected: Array<{
        city: string
        eventSlug: string
        oldLine: string
        newLine: string
        score: number
        passed: number
        total: number
        reasons: string[]
        missing: string[]
      }>
    }
  }
  error?: string
  detail?: string
}

type ShadowReportResponse = {
  success: boolean
  report?: {
    totals: {
      total: number
      avg_score: number | null
      true_switch_count: number
      fake_switch_count: number
      unlabeled_count: number
    }
    followups: Array<{
      seconds_after: number
      total: number
      avg_pnl: number | null
      win_count: number
    }>
  }
  error?: string
  detail?: string
}

type ShadowSignal = {
  id: number
  city_name: string
  event_slug: string
  event_title: string
  old_line_label: string
  new_line_label: string
  old_no_now: number | null
  new_yes_now: number | null
  new_yes_rise: number | null
  old_no_rise: number | null
  simulated_entry_price: number | null
  score: number
  reasons_json: string
  manual_label: string | null
  triggered_at: string
}

type SignalsResponse = {
  success: boolean
  signals?: ShadowSignal[]
  error?: string
  detail?: string
}

type SignalDetailResponse = {
  success: boolean
  signal?: ShadowSignal
  error?: string
  detail?: string
}

type ShadowManualLabel = 'true_switch' | 'fake_switch' | 'too_late' | 'flat_already' | 'bad_liquidity' | 'unclear'

const labelOptions: Array<{ label: ShadowManualLabel; text: string }> = [
  { label: 'true_switch', text: '真切换' },
  { label: 'fake_switch', text: '假切换' },
  { label: 'too_late', text: '太晚' },
  { label: 'flat_already', text: '已横盘' },
  { label: 'bad_liquidity', text: '流动性差' },
  { label: 'unclear', text: '不确定' },
]

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}c`
}

function formatSigned(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  const sign = value > 0 ? '+' : ''
  return `${sign}${Math.round(value * 100)}c`
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function secondsSince(value: string | null | undefined) {
  if (!value) return null
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return null
  return Math.max(0, Math.round((Date.now() - time) / 1000))
}

function formatAge(value: string | null | undefined) {
  const seconds = secondsSince(value)
  if (seconds == null) return '--'
  if (seconds < 60) return `${seconds}s 前`
  return `${Math.floor(seconds / 60)}m 前`
}

function parseReasons(value: string) {
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function signalKindFromReasons(reasons: string[]) {
  return reasons.includes('signal_type=early') ? 'early' : 'formal'
}

function polymarketEventHref(eventSlug: string | null | undefined) {
  return eventSlug ? `https://polymarket.com/event/${eventSlug}` : null
}

function MiniStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-lg font-semibold leading-tight text-slate-950">{value}</div>
      {hint ? <div className="mt-0.5 truncate text-[11px] text-slate-400">{hint}</div> : null}
    </div>
  )
}

export default function MobileWeatherShadowPage() {
  const [status, setStatus] = useState<ShadowStatusResponse['status'] | null>(null)
  const [report, setReport] = useState<NonNullable<ShadowReportResponse['report']> | null>(null)
  const [signals, setSignals] = useState<ShadowSignal[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<SignalDetailResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedDetail = detail?.signal?.id === selectedId ? detail : null
  const selectedSignal = selectedDetail?.signal ?? signals.find((signal) => signal.id === selectedId) ?? null
  const reasons = useMemo(() => (selectedSignal ? parseReasons(selectedSignal.reasons_json) : []), [selectedSignal])
  const selectedKind = signalKindFromReasons(reasons)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [statusRes, reportRes, signalsRes] = await Promise.all([
        fetch('/api/weather-shadow/status', { cache: 'no-store' }),
        fetch('/api/weather-shadow/report', { cache: 'no-store' }),
        fetch('/api/weather-shadow/signals?limit=100&excludeSignalType=flash_crash', { cache: 'no-store' }),
      ])
      const statusJson = (await statusRes.json()) as ShadowStatusResponse
      const reportJson = (await reportRes.json()) as ShadowReportResponse
      const signalsJson = (await signalsRes.json()) as SignalsResponse
      if (!statusJson.success) throw new Error(statusJson.detail || statusJson.error || 'status failed')
      if (!reportJson.success) throw new Error(reportJson.detail || reportJson.error || 'report failed')
      if (!signalsJson.success) throw new Error(signalsJson.detail || signalsJson.error || 'signals failed')
      setStatus(statusJson.status ?? null)
      setReport(reportJson.report ?? null)
      setSignals(signalsJson.signals ?? [])
      setSelectedId((current) => current ?? signalsJson.signals?.[0]?.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadDetail = useCallback(async (id: number) => {
    try {
      const response = await fetch(`/api/weather-shadow/signals/${id}`, { cache: 'no-store' })
      const json = (await response.json()) as SignalDetailResponse
      if (!json.success) throw new Error(json.detail || json.error || 'detail failed')
      setDetail(json)
    } catch (err) {
      setError(err instanceof Error ? err.message : '详情加载失败')
    }
  }, [])

  const labelSignal = async (label: ShadowManualLabel) => {
    if (!selectedSignal) return
    try {
      const response = await fetch(`/api/weather-shadow/signals/${selectedSignal.id}/label`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      })
      const json = (await response.json()) as { success: boolean; error?: string; detail?: string }
      if (!json.success) throw new Error(json.detail || json.error || '标注失败')
      await loadOverview()
      await loadDetail(selectedSignal.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : '标注失败')
    }
  }

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId)
  }, [loadDetail, selectedId])

  const runtime = status?.details
  const wsAgeSeconds = secondsSince(runtime?.lastWsMessageAt)
  const wsStale = Boolean(runtime?.lastWsMessageAt && wsAgeSeconds != null && wsAgeSeconds > 120)
  const workerHealthy = Boolean(status?.enabled && !wsStale)
  const followup30 = report?.followups.find((item) => item.seconds_after === 30)
  const eventHref = polymarketEventHref(selectedSignal?.event_slug)

  return (
    <div className="flex min-h-full w-full min-w-0 flex-col overflow-x-hidden bg-slate-50">
      <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-950">影子信号</h1>
            <p className="mt-0.5 truncate text-xs text-slate-500">Weather Shadow 移动监控</p>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 active:border-teal-200 active:text-teal-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      <div className="min-w-0 flex-1 px-3 py-3">
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div> : null}

        <section className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {workerHealthy ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-slate-400" />}
              <div>
                <div className="text-sm font-semibold text-slate-950">{workerHealthy ? 'Worker 运行中' : status?.enabled ? 'WS 延迟' : 'Worker 未运行'}</div>
                <div className="text-xs text-slate-500">心跳 {formatAge(status?.lastHeartbeatAt)} / WS {formatAge(runtime?.lastWsMessageAt)}</div>
              </div>
            </div>
            <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{wsStale ? 'stale' : runtime?.wsStatus ?? '--'}</span>
          </div>
          {status?.lastError ? <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">{status.lastError}</div> : null}
        </section>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <MiniStat label="信号数" value={String(report?.totals.total ?? 0)} hint="已入库候选" />
          <MiniStat label="平均分" value={report?.totals.avg_score == null ? '--' : report.totals.avg_score.toFixed(1)} />
          <MiniStat
            label="30s 胜率"
            value={followup30 && followup30.total ? `${Math.round((followup30.win_count / followup30.total) * 100)}%` : '--'}
            hint={followup30 ? `样本 ${followup30.total}` : '暂无 follow-up'}
          />
          <MiniStat label="待标注" value={String(report?.totals.unlabeled_count ?? 0)} hint={`真 ${report?.totals.true_switch_count ?? 0} / 假 ${report?.totals.fake_switch_count ?? 0}`} />
        </div>

        <section className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-950">
              <Activity className="h-4 w-4" />
              实时概览
            </div>
            <div className="text-xs text-slate-500">pair {runtime?.evaluatedPairCount ?? 0}</div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-md bg-slate-50 px-2 py-2">
              <div className="text-base font-semibold text-slate-950">{runtime?.discoveredGroupCount ?? 0}</div>
              <div className="text-[11px] text-slate-500">市场</div>
            </div>
            <div className="rounded-md bg-slate-50 px-2 py-2">
              <div className="text-base font-semibold text-slate-950">{runtime?.subscribedAssetCount ?? 0}</div>
              <div className="text-[11px] text-slate-500">assets</div>
            </div>
            <div className="rounded-md bg-slate-50 px-2 py-2">
              <div className="text-base font-semibold text-slate-950">{runtime?.armedPairCount ?? 0}</div>
              <div className="text-[11px] text-slate-500">armed</div>
            </div>
          </div>
        </section>

        {runtime?.topRejected?.length ? (
          <section className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
            <div className="mb-2 text-sm font-semibold text-slate-950">Top rejected</div>
            <div className="grid gap-2">
              {runtime.topRejected.slice(0, 3).map((item, index) => (
                <div key={`${item.city}-${item.oldLine}-${item.newLine}-${index}`} className="rounded-md bg-slate-50 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 truncate font-semibold text-slate-900">
                      {item.city}: {item.oldLine} → {item.newLine}
                    </div>
                    <span className="shrink-0 rounded bg-slate-900 px-1.5 py-0.5 font-semibold text-white">
                      {item.passed}/{item.total}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-slate-500">缺：{item.missing.join('，') || '--'}</div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="mt-3">
          <div className="mb-2 flex items-center gap-1.5 px-1 text-sm font-semibold text-slate-950">
            <Tag className="h-4 w-4" />
            信号列表
          </div>
          <div className="grid gap-2">
            {signals.length ? (
              signals.map((signal) => {
                const kind = signalKindFromReasons(parseReasons(signal.reasons_json))
                return (
                  <button
                    key={signal.id}
                    type="button"
                    onClick={() => setSelectedId(signal.id)}
                    className={`w-full rounded-lg border px-3 py-3 text-left ${
                      selectedId === signal.id ? 'border-teal-300 bg-teal-50' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-2">
                          <div className="truncate text-sm font-semibold text-slate-950">{signal.city_name}</div>
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${kind === 'early' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                            {kind === 'early' ? '早期' : '正式'}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-xs text-slate-500">
                          {signal.old_line_label} → {signal.new_line_label}
                        </div>
                      </div>
                      <div className="shrink-0 rounded-md bg-slate-950 px-2 py-1 text-xs font-semibold text-white">{signal.score}</div>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-slate-600">
                      <span>新YES {formatPrice(signal.new_yes_now)}</span>
                      <span>旧NO {formatPrice(signal.old_no_now)}</span>
                      <span>买NO {formatPrice(signal.simulated_entry_price)}</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>{formatTime(signal.triggered_at)}</span>
                      <span>{signal.manual_label ?? '未标注'}</span>
                    </div>
                  </button>
                )
              })
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-white px-3 py-8 text-center text-sm text-slate-500">暂无信号</div>
            )}
          </div>
        </section>

        {selectedSignal ? (
          <section className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <div className="truncate text-base font-semibold text-slate-950">{selectedSignal.city_name}</div>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${selectedKind === 'early' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {selectedKind === 'early' ? '早期异动' : '正式信号'}
                  </span>
                </div>
                <div className="mt-1 line-clamp-2 text-xs text-slate-500">{selectedSignal.event_title || selectedSignal.event_slug}</div>
              </div>
              {eventHref ? (
                <a href={eventHref} target="_blank" rel="noreferrer" className="shrink-0 rounded-md border border-slate-200 p-2 text-slate-600 active:border-teal-200 active:text-teal-700">
                  <ExternalLink className="h-4 w-4" />
                </a>
              ) : null}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <MiniStat label="切换方向" value={`${selectedSignal.old_line_label} → ${selectedSignal.new_line_label}`} />
              <MiniStat label="买入目标" value={`旧 NO ${formatPrice(selectedSignal.simulated_entry_price)}`} />
              <MiniStat label="当前盘口" value={`新 ${formatPrice(selectedSignal.new_yes_now)} / 旧 ${formatPrice(selectedSignal.old_no_now)}`} />
              <MiniStat label="35s 涨幅" value={`新 ${formatSigned(selectedSignal.new_yes_rise)} / 旧 ${formatSigned(selectedSignal.old_no_rise)}`} />
            </div>

            <div className="mt-3">
              <div className="mb-2 text-xs font-semibold text-slate-700">触发条件</div>
              <div className="flex flex-wrap gap-1.5">
                {reasons.length ? (
                  reasons.map((reason) => (
                    <span key={reason} className="rounded-md bg-slate-50 px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-100">
                      {reason}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">暂无</span>
                )}
              </div>
            </div>

            <div className="mt-4 border-t border-slate-100 pt-3">
              <div className="mb-2 text-xs font-semibold text-slate-700">人工标注</div>
              <div className="grid grid-cols-3 gap-2">
                {labelOptions.map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    onClick={() => void labelSignal(option.label)}
                    className={`h-9 rounded-md border px-2 text-xs font-medium ${
                      selectedSignal.manual_label === option.label
                        ? 'border-teal-500 bg-teal-50 text-teal-700'
                        : 'border-slate-200 bg-white text-slate-700 active:border-teal-200 active:bg-teal-50 active:text-teal-700'
                    }`}
                  >
                    {option.text}
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  )
}
