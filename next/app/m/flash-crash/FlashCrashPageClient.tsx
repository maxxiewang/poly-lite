'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, ExternalLink, RefreshCw, XCircle } from 'lucide-react'

type ShadowStatusResponse = {
  success: boolean
  status?: {
    enabled: boolean
    lastHeartbeatAt: string | null
    lastError: string | null
    details?: {
      wsStatus: string
      lastWsMessageAt: string | null
      discoveredGroupCount: number
      discoveredCityCount: number
      subscribedAssetCount: number
      flashCrashLineCount?: number
    }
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
  old_yes_now: number | null
  old_no_now: number | null
  old_yes_fall: number | null
  simulated_entry_price: number | null
  score: number
  reasons_json: string
  snapshot_json: string
  triggered_at: string
}

type ShadowFollowup = {
  id: number
  signal_id: number
  seconds_after: number
  old_yes_price: number | null
  old_no_price: number | null
  exit_bid_price: number | null
  paper_pnl: number | null
}

type ShadowOrder = {
  id: number
  signal_id: number
  signal_type: string
  token_id: string
  side: string
  outcome: string
  order_type: string
  status: 'skipped' | 'pending' | 'submitted' | 'failed'
  notional_usd: number
  price_cap: number | null
  observed_ask: number | null
  reason: string | null
  error: string | null
  attempted_at: string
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
  followups?: ShadowFollowup[]
  orders?: ShadowOrder[]
  error?: string
  detail?: string
}

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}c`
}

function formatMagnitude(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(Math.abs(value) * 100)}c`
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

function parseSnapshot(value: string | null | undefined) {
  if (!value) return {}
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

type MarketSnapshotLine = {
  label: string
  yesBid: number | null
  yesAsk: number | null
  noBid: number | null
  noAsk: number | null
  isFocus: boolean
}

function marketSnapshotLines(snapshot: Record<string, unknown>, key = 'marketSnapshot') {
  const marketSnapshot = snapshot[key]
  if (!marketSnapshot || typeof marketSnapshot !== 'object') return []
  const lines = (marketSnapshot as { lines?: unknown }).lines
  if (!Array.isArray(lines)) return []
  return lines
    .map((line) => {
      if (!line || typeof line !== 'object') return null
      const item = line as Record<string, unknown>
      return {
        label: String(item.label ?? ''),
        yesBid: typeof item.yesBid === 'number' ? item.yesBid : null,
        yesAsk: typeof item.yesAsk === 'number' ? item.yesAsk : null,
        noBid: typeof item.noBid === 'number' ? item.noBid : null,
        noAsk: typeof item.noAsk === 'number' ? item.noAsk : null,
        isFocus: Boolean(item.isFocus),
      } satisfies MarketSnapshotLine
    })
    .filter((line): line is MarketSnapshotLine => {
      if (!line || !line.label) return false
      if (line.isFocus) return true
      const yesBid = line.yesBid ?? 0
      const yesAsk = line.yesAsk ?? 0
      const noBid = line.noBid ?? 0
      const noAsk = line.noAsk ?? 0
      if ([yesBid, yesAsk, noBid, noAsk].some((value) => value >= 1)) return false
      return !(yesBid <= 0.01 && yesAsk <= 0.05 && noBid >= 0.95 && noAsk >= 0.95)
    })
}

function SnapshotLines({ title, lines }: { title: string; lines: MarketSnapshotLine[] }) {
  if (!lines.length) return null
  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
      <div className="text-xs font-semibold text-slate-800">{title}</div>
      <div className="mt-2 space-y-1">
        {lines.map((line) => (
          <div key={line.label} className={`rounded-md px-2 py-1.5 text-[11px] ${line.isFocus ? 'bg-rose-50 text-rose-900' : 'bg-slate-50 text-slate-600'}`}>
            <div className="font-semibold">{line.label}{line.isFocus ? ' *' : ''}</div>
            <div className="mt-0.5">YES {formatPrice(line.yesBid)} / {formatPrice(line.yesAsk)} · NO {formatPrice(line.noBid)} / {formatPrice(line.noAsk)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function SnapshotMissingNotice({ flash }: { flash: ReturnType<typeof parseFlashCrashReason> }) {
  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
      <div className="font-semibold">窗口起点快照缺失</div>
      <div className="mt-1">
        {flash
          ? `${flash.windowLabel} 前 YES ${formatPrice(flash.from)}，当前 ${formatPrice(flash.now)}，下跌 ${formatMagnitude(flash.fall)} / ${Math.round((flash.ratio ?? 0) * 100)}%。`
          : '这条信号没有保存窗口起点全档位快照。'}
      </div>
      <div className="mt-1 text-amber-700">新版 worker 重启后产生的新信号才会带完整快照。</div>
    </div>
  )
}

function parseFlashCrashReason(reasons: string[]) {
  const reason = reasons.find((item) => item.startsWith('flash_yes_drop_5s ') || item.startsWith('flash_yes_drop_10s ') || item.startsWith('flash_yes_drop_15s ') || item.startsWith('flash_yes_drop_20s '))
  if (!reason) return null
  const windowSeconds = reason.startsWith('flash_yes_drop_20s ') ? 20 : reason.startsWith('flash_yes_drop_15s ') ? 15 : reason.startsWith('flash_yes_drop_10s ') ? 10 : 5
  const parts = reason.split(/\s+/)
  const from = parts.find((part) => part.startsWith('from='))?.split('=')[1]
  const now = parts.find((part) => part.startsWith('now='))?.split('=')[1]
  const fall = parts.find((part) => part.startsWith('fall='))?.split('=')[1]
  const ratio = parts.find((part) => part.startsWith('ratio='))?.split('=')[1]
  return {
    windowSeconds,
    windowLabel: `${windowSeconds}s`,
    from: from == null ? null : Number(from),
    now: now == null ? null : Number(now),
    fall: fall == null ? null : Number(fall),
    ratio: ratio == null ? null : Number(ratio),
  }
}

function parseFlashCrashAskDropReason(reasons: string[]) {
  const reason = reasons.find((item) => item.startsWith('flash_yes_ask_drop_5s ') || item.startsWith('flash_yes_ask_drop_10s ') || item.startsWith('flash_yes_ask_drop_15s ') || item.startsWith('flash_yes_ask_drop_20s '))
  if (!reason) return null
  const windowSeconds = reason.startsWith('flash_yes_ask_drop_20s ') ? 20 : reason.startsWith('flash_yes_ask_drop_15s ') ? 15 : reason.startsWith('flash_yes_ask_drop_10s ') ? 10 : 5
  const parts = reason.split(/\s+/)
  const from = parts.find((part) => part.startsWith('from='))?.split('=')[1]
  const now = parts.find((part) => part.startsWith('now='))?.split('=')[1]
  const fall = parts.find((part) => part.startsWith('fall='))?.split('=')[1]
  const ratio = parts.find((part) => part.startsWith('ratio='))?.split('=')[1]
  return {
    windowSeconds,
    windowLabel: `${windowSeconds}s`,
    from: from == null ? null : Number(from),
    now: now == null ? null : Number(now),
    fall: fall == null ? null : Number(fall),
    ratio: ratio == null ? null : Number(ratio),
  }
}

function parseFlashCrashNoBidRiseReason(reasons: string[]) {
  const reason = reasons.find((item) => item.startsWith('flash_no_bid_rise_5s ') || item.startsWith('flash_no_bid_rise_10s ') || item.startsWith('flash_no_bid_rise_15s ') || item.startsWith('flash_no_bid_rise_20s '))
  if (!reason) return null
  const windowSeconds = reason.startsWith('flash_no_bid_rise_20s ') ? 20 : reason.startsWith('flash_no_bid_rise_15s ') ? 15 : reason.startsWith('flash_no_bid_rise_10s ') ? 10 : 5
  const parts = reason.split(/\s+/)
  const from = parts.find((part) => part.startsWith('from='))?.split('=')[1]
  const now = parts.find((part) => part.startsWith('now='))?.split('=')[1]
  const rise = parts.find((part) => part.startsWith('rise='))?.split('=')[1]
  return {
    windowSeconds,
    windowLabel: `${windowSeconds}s`,
    from: from == null ? null : Number(from),
    now: now == null ? null : Number(now),
    rise: rise == null ? null : Number(rise),
  }
}

function reasonValue(reasons: string[], key: string) {
  return reasons.find((reason) => reason.startsWith(`${key}=`))?.split('=')[1] ?? null
}

function flashStrategyLabel(strategy: string | null | undefined) {
  if (strategy === 'dual_drop') return 'Bid/Ask共振'
  if (strategy === 'bid_ask_amount_drop') return 'Bid/Ask同跌'
  if (strategy === 'bid_halving') return '已停用策略'
  return '未知策略'
}

function orderStatusClass(status: ShadowOrder['status']) {
  if (status === 'submitted') return 'bg-emerald-100 text-emerald-700'
  if (status === 'pending') return 'bg-blue-100 text-blue-700'
  if (status === 'failed') return 'bg-rose-100 text-rose-700'
  return 'bg-amber-100 text-amber-700'
}

function orderStatusText(status: ShadowOrder['status']) {
  if (status === 'submitted') return '已下单'
  if (status === 'pending') return '提交中'
  if (status === 'failed') return '失败'
  return '跳过'
}

function orderReasonText(reason: string | null | undefined) {
  const map: Record<string, string> = {
    execution_disabled: '实盘开关关闭',
    flash_crash_execution_disabled: '闪崩信号下单关闭',
    flash_crash_20s_simulation_only: '20s 仅模拟',
    flash_crash_late_minute_simulation_only: '03-10 / 33-40 仅模拟',
    flash_crash_window_simulation_only: '03-10 / 33-40 仅模拟',
    flash_crash_no_bid_too_low: 'NO bid 低于 50c',
    flash_crash_no_bid_rise_too_low: 'NO bid 上涨不足',
    flash_crash_ask_rebound_too_fast: 'YES ask 急拉回去',
    flash_crash_trade_confirmation_missing: '20s内缺少有效成交确认',
    flash_crash_not_lowest_line: '非最低档',
    flash_crash_city_disabled: '城市禁用',
    invalid_notional: '金额无效',
    missing_old_no_ask: '缺 NO ask',
    price_above_cap: '超过上限',
    daily_max_notional_reached: '达到日上限',
    place_market_order_ok: 'Polymarket 已接受',
    place_market_order_failed: 'Polymarket 失败',
  }
  return reason ? map[reason] ?? reason : '--'
}

function polymarketEventHref(eventSlug: string | null | undefined) {
  return eventSlug ? `https://polymarket.com/event/${eventSlug}` : null
}

function DetailCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-slate-950">{value}</div>
    </div>
  )
}

export default function MobileWeatherShadowFlashCrashPage() {
  const [status, setStatus] = useState<ShadowStatusResponse['status'] | null>(null)
  const [signals, setSignals] = useState<ShadowSignal[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detailDialogOpen, setDetailDialogOpen] = useState(false)
  const [detail, setDetail] = useState<SignalDetailResponse | null>(null)
  const [listOrders, setListOrders] = useState<Record<number, ShadowOrder>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selectedDetail = detail?.signal?.id === selectedId ? detail : null
  const selectedSignal = selectedDetail?.signal ?? signals.find((signal) => signal.id === selectedId) ?? null
  const selectedReasons = selectedSignal ? parseReasons(selectedSignal.reasons_json) : []
  const selectedFlash = parseFlashCrashReason(selectedReasons)
  const selectedFlashStrategy = reasonValue(selectedReasons, 'flash_strategy')
  const selectedFlashAskDrop = parseFlashCrashAskDropReason(selectedReasons)
  const selectedFlashNoBidRise = parseFlashCrashNoBidRiseReason(selectedReasons)
  const followup30 = selectedDetail?.followups?.find((item) => item.seconds_after === 30)
  const followup120 = selectedDetail?.followups?.find((item) => item.seconds_after === 120)
  const eventHref = polymarketEventHref(selectedSignal?.event_slug)
  const selectedSnapshot = parseSnapshot(selectedSignal?.snapshot_json)
  const selectedLookbackMarketSnapshotLines = marketSnapshotLines(selectedSnapshot, 'lookbackMarketSnapshot')
  const selectedMarketSnapshotLines = marketSnapshotLines(selectedSnapshot)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [statusRes, signalsRes] = await Promise.all([
        fetch('/api/flash-crash/status', { cache: 'no-store' }),
        fetch('/api/flash-crash/signals?limit=100', { cache: 'no-store' }),
      ])
      const statusJson = (await statusRes.json()) as ShadowStatusResponse
      const signalsJson = (await signalsRes.json()) as SignalsResponse
      if (!statusJson.success) throw new Error(statusJson.detail || statusJson.error || 'status failed')
      if (!signalsJson.success) throw new Error(signalsJson.detail || signalsJson.error || 'signals failed')
      setStatus(statusJson.status ?? null)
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
      const response = await fetch(`/api/flash-crash/signals/${id}`, { cache: 'no-store' })
      const json = (await response.json()) as SignalDetailResponse
      if (!json.success) throw new Error(json.detail || json.error || 'detail failed')
      setDetail(json)
    } catch (err) {
      setError(err instanceof Error ? err.message : '详情加载失败')
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId)
  }, [loadDetail, selectedId])

  useEffect(() => {
    let cancelled = false

    async function loadListOrders() {
      setListOrders({})
      const entries: Array<[number, ShadowOrder]> = []
      const batchSize = 8

      for (let start = 0; start < signals.length; start += batchSize) {
        const batch = signals.slice(start, start + batchSize)
        const results = await Promise.allSettled(
          batch.map(async (signal) => {
            const response = await fetch(`/api/flash-crash/signals/${signal.id}`, { cache: 'no-store' })
            const json = (await response.json()) as SignalDetailResponse
            if (!json.success) return null
            const order = json.orders?.[0]
            return order ? ([signal.id, order] as [number, ShadowOrder]) : null
          }),
        )

        for (const result of results) {
          if (result.status === 'fulfilled' && result.value) entries.push(result.value)
        }

        if (cancelled) return
        setListOrders(Object.fromEntries(entries))
      }
    }

    if (signals.length) void loadListOrders()
    else setListOrders({})

    return () => {
      cancelled = true
    }
  }, [signals])

  const runtime = status?.details
  const wsAgeSeconds = secondsSince(runtime?.lastWsMessageAt)
  const wsStale = Boolean(runtime?.lastWsMessageAt && wsAgeSeconds != null && wsAgeSeconds > 120)
  const workerHealthy = Boolean(status?.enabled && !wsStale)

  return (
    <div className="flex min-h-full w-full min-w-0 flex-col overflow-x-hidden bg-slate-50">
      <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-950">闪崩信号</h1>
            <p className="mt-0.5 truncate text-xs text-slate-500">Flash Crash 移动监控</p>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 active:border-rose-200 active:text-rose-700 disabled:opacity-60"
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

        <div className="mt-3 grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <div className="text-[11px] text-slate-500">闪崩评估</div>
            <div className="mt-0.5 text-lg font-semibold text-slate-950">{runtime?.flashCrashLineCount ?? 0}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <div className="text-[11px] text-slate-500">信号数</div>
            <div className="mt-0.5 text-lg font-semibold text-slate-950">{signals.length}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <div className="text-[11px] text-slate-500">市场</div>
            <div className="mt-0.5 text-lg font-semibold text-slate-950">{runtime?.discoveredGroupCount ?? 0}</div>
          </div>
        </div>

        <section className="mt-3">
          <div className="mb-2 px-1 text-sm font-semibold text-slate-950">闪崩列表</div>
          <div className="grid gap-2">
            {signals.length ? (
              signals.map((signal) => {
                const itemReasons = parseReasons(signal.reasons_json)
                const flash = parseFlashCrashReason(itemReasons)
                const flashAskDrop = parseFlashCrashAskDropReason(itemReasons)
                const flashNoBidRise = parseFlashCrashNoBidRiseReason(itemReasons)
                const itemStrategy = reasonValue(itemReasons, 'flash_strategy')
                const listOrder = listOrders[signal.id]
                const href = polymarketEventHref(signal.event_slug)
                const isSkipped = listOrder?.status === 'skipped'
                return (
                  <div
                    key={signal.id}
                    onClick={() => {
                      setSelectedId(signal.id)
                      setDetailDialogOpen(true)
                    }}
                    className={`w-full rounded-lg border px-3 py-2.5 text-left active:border-rose-300 ${
                      selectedId === signal.id ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <div className="truncate text-sm font-semibold text-slate-950">{signal.city_name}</div>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(event) => event.stopPropagation()}
                            className="shrink-0 rounded p-0.5 text-slate-400 active:text-rose-700"
                            aria-label={`打开 ${signal.city_name} Polymarket`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{flashStrategyLabel(itemStrategy)}</span>
                        {isSkipped ? (
                          <span className={`rounded-md px-2 py-1 text-xs font-semibold ${orderStatusClass(listOrder.status)}`}>
                            {orderStatusText(listOrder.status)}
                          </span>
                        ) : listOrder ? (
                          <span className={`text-xs font-semibold ${listOrder.status === 'submitted' ? 'text-emerald-700' : listOrder.status === 'failed' ? 'text-rose-700' : 'text-blue-700'}`}>
                            {orderStatusText(listOrder.status)}
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-slate-400">待记录</span>
                        )}
                      </div>
                    </div>
                    <div className="mt-1.5 flex items-center gap-3 text-sm text-slate-700">
                      <span>目标桶 <strong className="font-semibold text-slate-950">{signal.old_line_label}</strong></span>
                      <span>NO档位 <strong className="font-semibold text-slate-950">{formatPrice(signal.simulated_entry_price)}</strong></span>
                    </div>
                    <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-[11px] text-slate-500">
                      <span className="rounded bg-slate-50 px-1.5 py-1">bid {formatMagnitude(flash?.fall)} / {typeof flash?.ratio === 'number' ? `${Math.round(flash.ratio * 100)}%` : '--'}</span>
                      <span className="rounded bg-slate-50 px-1.5 py-1">ask {formatMagnitude(flashAskDrop?.fall)} / {typeof flashAskDrop?.ratio === 'number' ? `${Math.round(flashAskDrop.ratio * 100)}%` : '--'}</span>
                      <span className="rounded bg-slate-50 px-1.5 py-1">NO {formatSigned(flashNoBidRise?.rise)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-rose-700">{formatTime(signal.triggered_at)}</span>
                      <span className="min-w-0 truncate text-right text-slate-400">
                        {flash?.windowLabel ?? '--'} {formatMagnitude(flash?.fall ?? signal.old_yes_fall)}
                        {listOrder?.reason ? ` · ${orderReasonText(listOrder.reason)}` : ''}
                      </span>
                    </div>
                  </div>
                )
              })
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-white px-3 py-8 text-center text-sm text-slate-500">暂无闪崩信号</div>
            )}
          </div>
        </section>

        {selectedSignal && detailDialogOpen ? (
          <div className="fixed inset-0 z-50 bg-slate-950/45 p-3" onClick={() => setDetailDialogOpen(false)}>
            <section
              className="mx-auto flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <div className="truncate text-base font-semibold text-slate-950">{selectedSignal.city_name}</div>
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                      {flashStrategyLabel(selectedFlashStrategy)}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-xs text-slate-500">{selectedSignal.event_title || selectedSignal.event_slug}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {eventHref ? (
                    <a href={eventHref} target="_blank" rel="noreferrer" className="rounded-md border border-slate-200 p-2 text-slate-600 active:border-rose-200 active:text-rose-700">
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setDetailDialogOpen(false)}
                    className="rounded-md border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 active:border-rose-200 active:text-rose-700"
                  >
                    关闭
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto p-3">

            <div className="mt-3 grid grid-cols-2 gap-2">
              <DetailCell label="当前温度桶" value={selectedSignal.old_line_label} />
              <DetailCell label="买入目标" value={`当前 NO ${formatPrice(selectedSignal.simulated_entry_price)}`} />
              <DetailCell label="当前盘口" value={`YES ${formatPrice(selectedSignal.old_yes_now)} / NO ${formatPrice(selectedSignal.old_no_now)}`} />
              <DetailCell
                label={`YES bid ${selectedFlash?.windowLabel ?? '--'} 跌幅`}
                value={`${formatMagnitude(selectedFlash?.fall ?? selectedSignal.old_yes_fall)} / ${typeof selectedFlash?.ratio === 'number' ? `${Math.round(selectedFlash.ratio * 100)}%` : '--'}`}
              />
              <DetailCell
                label="YES ask 跌幅"
                value={`${formatMagnitude(selectedFlashAskDrop?.fall)} / ${typeof selectedFlashAskDrop?.ratio === 'number' ? `${Math.round(selectedFlashAskDrop.ratio * 100)}%` : '--'}`}
              />
              <DetailCell
                label="NO bid 上涨"
                value={`${formatPrice(selectedFlashNoBidRise?.from)} -> ${formatPrice(selectedFlashNoBidRise?.now)}，${formatSigned(selectedFlashNoBidRise?.rise)}`}
              />
              <DetailCell label={`${selectedFlash?.windowLabel ?? '--'} 前 YES`} value={formatPrice(selectedFlash?.from)} />
              <DetailCell label="当前 YES" value={formatPrice(selectedFlash?.now ?? selectedSignal.old_yes_now)} />
              <DetailCell label="后续表现" value={`30s ${formatSigned(followup30?.paper_pnl)} / 120s ${formatSigned(followup120?.paper_pnl)}`} />
              <DetailCell label="触发时间" value={formatTime(selectedSignal.triggered_at)} />
            </div>

            <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {selectedFlashStrategy === 'bid_ask_amount_drop'
                ? 'Bid/Ask同跌标准：仅在 00-10、20-40、50-60 分钟段发现信号；YES bid 与 YES ask 在 5s / 10s / 15s 同一窗口内同时下跌 >= 15c；买当前 NO ask <= 90c；当前桶 NO bid 必须高于下一桶 NO bid；必须是有效最低档。实盘下单不再要求 NO bid 在命中窗口内上涨，仍等待最多 20s 的有效成交确认。'
                : selectedFlashStrategy === 'dual_drop'
                  ? '闪崩共振标准：仅在 00-10、20-40、50-60 分钟段发现信号；YES bid 跌幅 >= 25% 且下跌 > 10c；YES ask 跌幅 >= 15% 且下跌 > 10c；买当前 NO ask <= 90c；当前桶 NO bid 必须高于下一桶 NO bid；必须是有效最低档。实盘下单要求 NO bid 在命中窗口内上涨 > 5c，并等待最多 20s 的有效成交确认；20s、03-10 / 33-40 时间段仅模拟。'
                  : '该策略已停用，不再产生新信号。'}
            </div>

            {selectedLookbackMarketSnapshotLines.length ? (
              <SnapshotLines title={`窗口起点快照（${selectedFlash?.windowLabel ?? '--'} 前）`} lines={selectedLookbackMarketSnapshotLines} />
            ) : (
              <SnapshotMissingNotice flash={selectedFlash} />
            )}
            <SnapshotLines title="触发时快照" lines={selectedMarketSnapshotLines} />

            <div className="mt-3">
              <div className="mb-2 text-xs font-semibold text-slate-700">触发条件</div>
              <div className="flex flex-wrap gap-1.5">
                {selectedReasons.length ? (
                  selectedReasons.map((reason) => (
                    <span key={reason} className="rounded-md bg-slate-50 px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-100">
                      {reason}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">暂无</span>
                )}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <DetailCell label="规则：有效最低档" value={reasonValue(selectedReasons, 'flash_is_lowest_line') === 'true' ? '通过' : '未通过'} />
              <DetailCell label="有效最低档" value={reasonValue(selectedReasons, 'flash_effective_lowest_line_label') ?? '--'} />
            </div>
              </div>
          </section>
          </div>
        ) : null}
      </div>
    </div>
  )
}
