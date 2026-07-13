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
      flashCrashVolatileBlockedCount?: number
      flashCrashVolatileBlocked?: Array<{
        city: string
        eventSlug: string
        line: string
        range: number
        lowBid: number
        highBid: number
        windowLabel?: string
        windowStartAt: string
        windowEndAt: string
        detectedAt: string
        expiresAt: string
      }>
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
  reverseYesOrderLegs?: ReverseYesOrderLeg[]
  error?: string
  detail?: string
}

type ReverseYesOrderLeg = {
  id: number
  parent_order_id: number | null
  leg: 'entry_buy' | 'exit_sell'
  exchange_order_id: string | null
  side: 'BUY' | 'SELL'
  limit_price: number
  requested_shares: number
  filled_shares: number
  average_fill_price: number | null
  status: 'pending' | 'live' | 'filled' | 'cancelled' | 'failed'
  cancel_requested_at: string | null
  error: string | null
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

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}%`
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function formatClockSeconds(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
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

type FlashFastMidEvidence = {
  from: number | null
  now: number | null
  rise: number | null
  fromAt: string | null
  nowAt: string | null
  fromBid: number | null
  fromAsk: number | null
  nowBid: number | null
  nowAsk: number | null
  bidRise: number | null
  askRise: number | null
  elapsedMs: number | null
}

function numberField(item: Record<string, unknown>, key: string) {
  return typeof item[key] === 'number' && Number.isFinite(item[key]) ? item[key] as number : null
}

function parseFlashFastMidEvidence(snapshot: Record<string, unknown>): FlashFastMidEvidence | null {
  const raw = snapshot.flashFastMidEvidence
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  return {
    from: numberField(item, 'from'),
    now: numberField(item, 'now'),
    rise: numberField(item, 'rise'),
    fromAt: typeof item.fromAt === 'string' ? item.fromAt : null,
    nowAt: typeof item.nowAt === 'string' ? item.nowAt : null,
    fromBid: numberField(item, 'fromBid'),
    fromAsk: numberField(item, 'fromAsk'),
    nowBid: numberField(item, 'nowBid'),
    nowAsk: numberField(item, 'nowAsk'),
    bidRise: numberField(item, 'bidRise'),
    askRise: numberField(item, 'askRise'),
    elapsedMs: numberField(item, 'elapsedMs'),
  }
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

function SnapshotLines({ title, lines, focusNoRiseLabel }: { title: string; lines: MarketSnapshotLine[]; focusNoRiseLabel?: string | null }) {
  if (!lines.length) return null
  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
      <div className="text-xs font-semibold text-slate-800">{title}</div>
      <div className="mt-2 space-y-1">
        {lines.map((line) => (
          <div key={line.label} className={`rounded-md px-2 py-1.5 text-[11px] ${line.isFocus ? 'bg-rose-50 text-rose-900' : 'bg-slate-50 text-slate-600'}`}>
            <div className="font-semibold">{line.label}{line.isFocus ? ' *' : ''}</div>
            <div className="mt-0.5">
              YES {formatPrice(line.yesBid)} / {formatPrice(line.yesAsk)} · NO {formatPrice(line.noBid)} / {formatPrice(line.noAsk)}
              {line.isFocus && focusNoRiseLabel ? <span className="ml-1 font-medium text-rose-600">{focusNoRiseLabel}</span> : null}
            </div>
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

function parseFlashCrashNoAskRiseReason(reasons: string[]) {
  const reason = reasons.find((item) => item.startsWith('flash_no_ask_rise_5s ') || item.startsWith('flash_no_ask_rise_10s '))
  if (!reason) return null
  const windowSeconds = reason.startsWith('flash_no_ask_rise_10s ') ? 10 : 5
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

function parseFlashCrashNoMidRiseReason(reasons: string[]) {
  const reason = reasons.find((item) => item.startsWith('flash_no_mid_fast_rise_3s ') || item.startsWith('flash_no_mid_rise_5s ') || item.startsWith('flash_no_mid_rise_10s '))
  if (!reason) return null
  const windowSeconds = reason.startsWith('flash_no_mid_fast_rise_3s ') ? 3 : reason.startsWith('flash_no_mid_rise_10s ') ? 10 : 5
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

function reasonNumber(reasons: string[], key: string, fallback: number) {
  const value = Number(reasonValue(reasons, key))
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function reportMinutesText(value: string | null | undefined) {
  if (!value || value === 'na') return null
  const minutes = value
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isInteger(item) && item >= 0 && item < 60)
  if (!minutes.length) return null
  return minutes.map((minute) => `HH:${String(minute).padStart(2, '0')}`).join('/')
}

function flashStrategyLabel(strategy: string | null | undefined) {
  if (strategy === 'dual_drop') return 'Bid/Ask共振（已停用）'
  if (strategy === 'bid_ask_amount_drop') return 'Bid/Ask同跌'
  if (strategy === 'no_bid_ask_rise') return 'NO Bid/Ask共涨'
  if (strategy === 'no_mid_fast_rise') return 'NO Mid极速40'
  if (strategy === 'no_mid_fast_rise_30') return 'NO Mid极速30'
  if (strategy === 'no_mid_fast_reverse_yes_40') return 'NO Mid反向YES40'
  if (strategy === 'no_mid_fast_reverse_yes_30') return 'NO Mid反向YES30'
  if (strategy === 'bid_halving') return '已停用策略'
  return '未知策略'
}

function flashStrategyBadgeClass(strategy: string | null | undefined) {
  if (strategy === 'no_mid_fast_reverse_yes_40' || strategy === 'no_mid_fast_reverse_yes_30') return 'bg-violet-100 text-violet-700'
  if (strategy === 'no_mid_fast_rise' || strategy === 'no_mid_fast_rise_30') return 'bg-rose-100 text-rose-700'
  return 'bg-slate-100 text-slate-700'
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
    real_order_disabled: '真实下单总开关关闭',
    flash_crash_execution_disabled: '闪崩信号下单关闭',
    flash_crash_strategy_execution_disabled: '该策略真实下单关闭',
    flash_crash_reverse_yes_real_disabled: 'NO Mid反向YES 实盘开关关闭，仅记录信号',
    reverse_yes_bid_missing: 'YES bid 缺失，未提交买单',
    reverse_yes_bid_above_cap: 'YES bid 高于 25c 入场门槛，未提交买单',
    reverse_yes_ask_missing: '历史记录：YES ask 缺失，未提交买单',
    reverse_yes_ask_above_cap: '历史记录：YES ask 高于旧版 25c 上限，未提交买单',
    flash_crash_20s_simulation_only: '20s 仅模拟',
    flash_crash_late_minute_simulation_only: '旧版统一时间段仅模拟',
    flash_crash_window_simulation_only: '城市报时窗口外，仅模拟',
    flash_crash_no_bid_too_low: 'NO bid 低于 50c',
    flash_crash_no_bid_rise_too_low: 'NO bid 上涨不足',
    flash_crash_no_spread_too_wide: 'NO spread 过宽',
    flash_crash_ask_rebound_too_fast: 'YES ask 急拉回去',
    flash_crash_trade_confirmation_missing: '20s内缺少有效成交确认',
    flash_crash_not_lowest_line: '非最低档',
    flash_crash_city_disabled: '城市禁用',
    invalid_notional: '金额无效',
    missing_old_no_ask: '缺 NO ask',
    price_above_cap: '超过上限',
    resting_limit_price_invalid: '挂单价格无效',
    resting_limit_size_invalid: '挂单数量无效',
    daily_max_notional_reached: '达到日上限',
    place_market_order_ok: 'Polymarket 已接受',
    place_market_order_failed: 'Polymarket 失败',
    placing_limit_order: '提交挂单中',
    place_limit_order_ok: 'GTD 挂单已接受',
    place_limit_order_failed: 'GTD 挂单失败',
    limit_order_cancel_requested: '已请求撤单',
    limit_order_cancel_failed: '撤单失败',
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
      <div className="mt-0.5 break-words text-sm font-semibold text-slate-950">{value}</div>
    </div>
  )
}

function reverseYesLegStatusText(status: ReverseYesOrderLeg['status']) {
  const labels: Record<ReverseYesOrderLeg['status'], string> = {
    pending: '待提交',
    live: '挂单中',
    filled: '已成交',
    cancelled: '已撤单',
    failed: '失败',
  }
  return labels[status]
}

function RuleCheckCard({ index, title, value, threshold }: { index: number; title: string; value: string; threshold: string }) {
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-950">{index}. {title}</div>
        <span className="shrink-0 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">通过</span>
      </div>
      <div className="mt-1.5 space-y-1 text-[11px] text-slate-600">
        <div>当前：{value}</div>
        <div>阈值：{threshold}</div>
      </div>
    </div>
  )
}

export default function MobileWeatherShadowFlashCrashPage() {
  const [status, setStatus] = useState<ShadowStatusResponse['status'] | null>(null)
  const [signals, setSignals] = useState<ShadowSignal[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detailDialogOpen, setDetailDialogOpen] = useState(false)
  const [volatileDialogOpen, setVolatileDialogOpen] = useState(false)
  const [detail, setDetail] = useState<SignalDetailResponse | null>(null)
  const [listOrders, setListOrders] = useState<Record<number, ShadowOrder>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selectedDetail = detail?.signal?.id === selectedId ? detail : null
  const selectedSignal = selectedDetail?.signal ?? signals.find((signal) => signal.id === selectedId) ?? null
  const selectedOrder = selectedDetail?.orders?.[0] ?? null
  const reverseYesOrderLegs = selectedDetail?.reverseYesOrderLegs ?? []
  const reverseYesEntryLegs = reverseYesOrderLegs.filter((leg) => leg.leg === 'entry_buy')
  const reverseYesExitLegs = reverseYesOrderLegs.filter((leg) => leg.leg === 'exit_sell')
  const selectedReasons = selectedSignal ? parseReasons(selectedSignal.reasons_json) : []
  const selectedFlash = parseFlashCrashReason(selectedReasons)
  const selectedFlashStrategy = reasonValue(selectedReasons, 'flash_strategy')
  const selectedIsFastReverseYesStrategy =
    selectedFlashStrategy === 'no_mid_fast_reverse_yes_40' ||
    selectedFlashStrategy === 'no_mid_fast_reverse_yes_30'
  const selectedIsFastReverseYes30Strategy = selectedFlashStrategy === 'no_mid_fast_reverse_yes_30'
  const selectedIsFastMidStrategy =
    selectedFlashStrategy === 'no_mid_fast_rise' ||
    selectedFlashStrategy === 'no_mid_fast_rise_30' ||
    selectedFlashStrategy === 'no_mid_fast_reverse_yes_40' ||
    selectedFlashStrategy === 'no_mid_fast_reverse_yes_30'
  const selectedFlashAskDrop = parseFlashCrashAskDropReason(selectedReasons)
  const selectedFlashNoBidRise = parseFlashCrashNoBidRiseReason(selectedReasons)
  const selectedFlashNoAskRise = parseFlashCrashNoAskRiseReason(selectedReasons)
  const selectedFlashNoMidRise = parseFlashCrashNoMidRiseReason(selectedReasons)
  const selectedFlashNoSpreadValue = reasonValue(selectedReasons, 'flash_no_spread')
  const selectedFlashNoSpread = selectedFlashNoSpreadValue == null || selectedFlashNoSpreadValue === 'na' ? null : Number(selectedFlashNoSpreadValue)
  const selectedBidAskDropThreshold = reasonNumber(selectedReasons, 'flash_bid_ask_amount_min_drop_threshold', 0.15)
  const selectedNoBidRiseThreshold = reasonNumber(selectedReasons, 'flash_no_bid_rise_threshold', 0.1)
  const selectedNoAskRiseThreshold = reasonNumber(selectedReasons, 'flash_no_ask_rise_threshold', 0.1)
  const selectedNoMidRiseThreshold = reasonNumber(selectedReasons, 'flash_no_mid_rise_threshold', 0.15)
  const selectedFastNoMidRiseThreshold = reasonNumber(selectedReasons, 'flash_fast_no_mid_rise_threshold', 0.4)
  const selectedBidAskDropThresholdText = formatMagnitude(selectedBidAskDropThreshold)
  const selectedNoBidRiseThresholdText = formatMagnitude(selectedNoBidRiseThreshold)
  const selectedNoAskRiseThresholdText = formatMagnitude(selectedNoAskRiseThreshold)
  const selectedNoMidRiseThresholdText = formatMagnitude(selectedNoMidRiseThreshold)
  const selectedFastNoMidRiseThresholdText = formatMagnitude(selectedFastNoMidRiseThreshold)
  const selectedFocusNoRiseLabel = `${formatMagnitude(selectedFlashNoBidRise?.rise)} | ${formatMagnitude(selectedFlashNoAskRise?.rise)} | ${formatMagnitude(selectedFlashNoMidRise?.rise)}`
  const selectedCitySignalWindowMode = reasonValue(selectedReasons, 'city_signal_window')
  const selectedCitySignalAirportCode = reasonValue(selectedReasons, 'city_signal_airport_code')
  const selectedCitySignalWindowTemplate = reasonValue(selectedReasons, 'city_signal_window_template')
  const selectedCitySignalWindowLabel = reasonValue(selectedReasons, 'city_signal_window_label')
  const selectedCitySignalReportMinutes = reportMinutesText(reasonValue(selectedReasons, 'city_signal_report_minutes'))
  const selectedCitySignalWindowText =
    selectedCitySignalWindowMode === 'live'
      ? [
          selectedCitySignalAirportCode && selectedCitySignalAirportCode !== 'na' ? selectedCitySignalAirportCode : null,
          selectedCitySignalReportMinutes ? `UTC ${selectedCitySignalReportMinutes}` : selectedCitySignalWindowLabel,
          selectedCitySignalWindowTemplate,
        ]
          .filter(Boolean)
          .join(' · ')
      : null
  const followup30 = selectedDetail?.followups?.find((item) => item.seconds_after === 30)
  const followup120 = selectedDetail?.followups?.find((item) => item.seconds_after === 120)
  const eventHref = polymarketEventHref(selectedSignal?.event_slug)
  const selectedSnapshot = parseSnapshot(selectedSignal?.snapshot_json)
  const selectedFastMidEvidence = parseFlashFastMidEvidence(selectedSnapshot)
  const selectedFlashYesBidValue = reasonValue(selectedReasons, 'flash_yes_bid')
  const selectedFlashYesBid = selectedFlashYesBidValue == null || selectedFlashYesBidValue === 'na'
    ? null
    : Number.isFinite(Number(selectedFlashYesBidValue))
      ? Number(selectedFlashYesBidValue)
      : null
  const selectedReverseYesEntryLimit = selectedFlashYesBid != null && selectedFlashYesBid <= 0.25 ? Math.min(selectedFlashYesBid + 0.05, 0.3) : null
  const selectedFastStrategyLabel = selectedIsFastReverseYes30Strategy ? 'NO Mid反向YES30' : 'NO Mid反向YES40'
  const selectedLookbackMarketSnapshotLines = marketSnapshotLines(selectedSnapshot, 'lookbackMarketSnapshot')
  const selectedMarketSnapshotLines = marketSnapshotLines(selectedSnapshot)
  const selectedNextLineLabel = reasonValue(selectedReasons, 'flash_next_line_label')
  const selectedNextNoBid = reasonValue(selectedReasons, 'flash_next_no_bid')
  const selectedIsLowestLine = reasonValue(selectedReasons, 'flash_is_lowest_line') === 'true'
  const selectedLineCount = reasonValue(selectedReasons, 'flash_line_count')
  const selectedEffectiveLowestLineIndex = reasonValue(selectedReasons, 'flash_effective_lowest_line_index')
  const selectedEffectiveLowestLineLabel = reasonValue(selectedReasons, 'flash_effective_lowest_line_label')
  const selectedEffectiveLowestMaxNoAsk = reasonValue(selectedReasons, 'flash_effective_lowest_max_no_ask')
  const selectedRuleChecks = selectedSignal
    ? [
        ...(selectedIsFastMidStrategy
          ? [
              {
                title: `NO mid ${selectedFlashNoMidRise?.windowLabel ?? '3s'} 极速上涨`,
                value: `NO mid ${formatPrice(selectedFlashNoMidRise?.from)} -> ${formatPrice(selectedFlashNoMidRise?.now)}，上涨 ${formatSigned(selectedFlashNoMidRise?.rise)}`,
                threshold: `${selectedFlashNoMidRise?.windowLabel ?? '3s'} 内上涨 >= ${selectedFastNoMidRiseThresholdText}`,
              },
            ]
          : selectedFlashStrategy === 'no_bid_ask_rise'
          ? [
              {
                title: `NO bid ${selectedFlashNoBidRise?.windowLabel ?? '--'} 内上涨`,
                value: `NO bid ${formatPrice(selectedFlashNoBidRise?.from)} -> ${formatPrice(selectedFlashNoBidRise?.now)}，上涨 ${formatSigned(selectedFlashNoBidRise?.rise)}`,
                threshold: `${selectedFlashNoBidRise?.windowLabel ?? '5s/10s'} 内上涨 > ${selectedNoBidRiseThresholdText}`,
              },
              {
                title: `NO ask ${selectedFlashNoAskRise?.windowLabel ?? '--'} 内上涨`,
                value: `NO ask ${formatPrice(selectedFlashNoAskRise?.from)} -> ${formatPrice(selectedFlashNoAskRise?.now)}，上涨 ${formatSigned(selectedFlashNoAskRise?.rise)}`,
                threshold: `${selectedFlashNoAskRise?.windowLabel ?? '5s/10s'} 内上涨 > ${selectedNoAskRiseThresholdText}`,
              },
              {
                title: `NO mid ${selectedFlashNoMidRise?.windowLabel ?? '--'} 内上涨`,
                value: `NO mid ${formatPrice(selectedFlashNoMidRise?.from)} -> ${formatPrice(selectedFlashNoMidRise?.now)}，上涨 ${formatSigned(selectedFlashNoMidRise?.rise)}`,
                threshold: `${selectedFlashNoMidRise?.windowLabel ?? '5s/10s'} 内上涨 >= ${selectedNoMidRiseThresholdText}`,
              },
            ]
          : [
              {
                title:
                  selectedFlashStrategy === 'bid_ask_amount_drop'
                    ? `YES bid ${selectedFlash?.windowLabel ?? '--'} 内下跌 >= ${selectedBidAskDropThresholdText}`
                    : selectedFlashStrategy === 'dual_drop'
                      ? `已停用策略：YES bid ${selectedFlash?.windowLabel ?? '--'} 内明显下跌`
                      : '已停用策略',
                value: `YES bid ${formatPrice(selectedFlash?.from)} -> ${formatPrice(selectedFlash?.now)}，下跌 ${formatMagnitude(selectedFlash?.fall)} / ${formatPercent(selectedFlash?.ratio)}`,
                threshold:
                  selectedFlashStrategy === 'bid_ask_amount_drop'
                    ? `${selectedFlash?.windowLabel ?? '5s/10s/15s'} 内下跌 >= ${selectedBidAskDropThresholdText}`
                    : selectedFlashStrategy === 'dual_drop'
                      ? `${selectedFlash?.windowLabel ?? '5s/10s/20s'} 内跌幅 >= 25%，且 > 10c`
                      : '不再启用',
              },
              ...(selectedFlashStrategy === 'dual_drop' || selectedFlashStrategy === 'bid_ask_amount_drop'
                ? [{
                    title: `YES ask ${selectedFlash?.windowLabel ?? '--'} 内同步下跌`,
                    value: `YES ask ${formatPrice(selectedFlashAskDrop?.from)} -> ${formatPrice(selectedFlashAskDrop?.now)}，下跌 ${formatMagnitude(selectedFlashAskDrop?.fall)} / ${formatPercent(selectedFlashAskDrop?.ratio)}`,
                    threshold:
                      selectedFlashStrategy === 'bid_ask_amount_drop'
                        ? `${selectedFlash?.windowLabel ?? '5s/10s/15s'} 内下跌 >= ${selectedBidAskDropThresholdText}`
                        : `${selectedFlash?.windowLabel ?? '5s/10s/20s'} 内跌幅 >= 15%，且 > 10c`,
                  }]
                : []),
            ]),
        ...(selectedIsFastMidStrategy ? [] : [{
          title: '当前 NO bid 高于下一桶',
          value: `当前 ${formatPrice(selectedSignal.old_no_now)}；下一桶 ${selectedNextLineLabel && selectedNextLineLabel !== 'na' ? `${selectedNextLineLabel} ` : ''}${selectedNextNoBid && selectedNextNoBid !== 'na' ? formatPrice(Number(selectedNextNoBid)) : '--'}`,
          threshold: '要求 当前桶 NO bid > 下一桶 NO bid',
        }]),
        {
          title: '必须是有效最低档',
          value: selectedIsLowestLine ? `当前 ${selectedSignal.old_line_label} 是有效最低档` : `当前 ${selectedSignal.old_line_label} 不是有效最低档`,
          threshold:
            selectedEffectiveLowestLineIndex != null && selectedLineCount != null
              ? `有效最低档：${Number(selectedEffectiveLowestLineIndex) + 1} / ${selectedLineCount}，${selectedEffectiveLowestLineLabel ?? '--'}；阈值 ${
                  selectedEffectiveLowestMaxNoAsk ? `NO ask <= ${formatPrice(Number(selectedEffectiveLowestMaxNoAsk))}` : 'NO ask <= 99c'
                }`
              : '要求当前桶等于有效最低档',
        },
      ]
    : []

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
  const volatileBlocked = runtime?.flashCrashVolatileBlocked ?? []
  const volatileBlockedCount = runtime?.flashCrashVolatileBlockedCount ?? volatileBlocked.length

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

        <button
          type="button"
          onClick={() => setVolatileDialogOpen(true)}
          className="mt-2 flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-left active:border-amber-300 active:bg-amber-50"
        >
          <span className="text-xs font-semibold text-slate-700">盘口异动已过滤</span>
          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">{volatileBlockedCount}</span>
        </button>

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
                        <span className={`rounded-md px-2 py-1 text-xs font-semibold ${flashStrategyBadgeClass(itemStrategy)}`}>{flashStrategyLabel(itemStrategy)}</span>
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
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${flashStrategyBadgeClass(selectedFlashStrategy)}`}>
                      {flashStrategyLabel(selectedFlashStrategy)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {selectedCitySignalWindowText ? (
                      <span className="rounded-md bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700">{selectedCitySignalWindowText}</span>
                    ) : null}
                    <span className="line-clamp-1 min-w-0 text-xs text-slate-500">{selectedSignal.event_title || selectedSignal.event_slug}</span>
                  </div>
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

            {selectedIsFastMidStrategy && selectedFastMidEvidence ? (
              <section className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-sm font-semibold text-slate-950">极速证据</h2>
                      <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">rolling 3s</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-4 text-slate-500">信号直接使用的 rolling 采样点，不是触发时端点快照。</p>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-medium text-slate-500">目标桶</div>
                    <div className="mt-0.5 text-xl font-semibold tabular-nums text-slate-900">{selectedSignal.old_line_label}</div>
                  </div>
                </div>

                <div className="mt-2 rounded-md border border-rose-100 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-800">
                  <span className="font-semibold">策略标准：</span>
                  {selectedIsFastReverseYesStrategy
                    ? `${selectedFastStrategyLabel}：NO mid 在 rolling 3s 内上涨 >= ${selectedFastNoMidRiseThresholdText}；仅要求有效最低档。YES bid 必须 <= 25c；GTD 买 YES，限价 YES bid + 5c，最高 30c，固定 5 shares，60s 撤单。`
                    : `NO mid 在 rolling 3s 内上涨 >= ${selectedFastNoMidRiseThresholdText}；仅要求有效最低档。`}
                </div>

                <div className="mt-2 overflow-hidden rounded-md border border-slate-200 bg-white">
                  <div className="grid grid-cols-[48px_minmax(0,1fr)_86px] border-b border-slate-100 bg-slate-50 px-2 py-1.5 text-[10px] font-semibold text-slate-500">
                    <div>样本</div>
                    <div>时间 / NO bid/ask</div>
                    <div className="text-right">NO mid</div>
                  </div>
                  <div className="grid grid-cols-[48px_minmax(0,1fr)_86px] items-center px-2 py-2 text-xs">
                    <div className="font-semibold text-slate-700">low</div>
                    <div className="min-w-0 text-slate-700">
                      <div>{formatClockSeconds(selectedFastMidEvidence.fromAt)}</div>
                      <div className="mt-0.5 font-semibold text-slate-950">{formatPrice(selectedFastMidEvidence.fromBid)} / {formatPrice(selectedFastMidEvidence.fromAsk)}</div>
                    </div>
                    <div className="text-right font-semibold text-slate-950">{formatPrice(selectedFastMidEvidence.from)}</div>
                  </div>
                  <div className="grid grid-cols-[48px_minmax(0,1fr)_86px] items-center border-t border-slate-100 px-2 py-2 text-xs">
                    <div className="font-semibold text-rose-700">high</div>
                    <div className="min-w-0 text-slate-700">
                      <div>{formatClockSeconds(selectedFastMidEvidence.nowAt)}</div>
                      <div className="mt-0.5 font-semibold text-slate-950">{formatPrice(selectedFastMidEvidence.nowBid)} / {formatPrice(selectedFastMidEvidence.nowAsk)}</div>
                    </div>
                    <div className="text-right font-semibold text-rose-700">{formatPrice(selectedFastMidEvidence.now)}</div>
                  </div>
                </div>

                <div className="mt-2 grid grid-cols-2 gap-2">
                  <DetailCell label="NO mid 涨幅" value={`${formatPrice(selectedFastMidEvidence.from)} -> ${formatPrice(selectedFastMidEvidence.now)}，${formatSigned(selectedFastMidEvidence.rise)}`} />
                  <DetailCell label="盘口分解" value={`bid ${formatSigned(selectedFastMidEvidence.bidRise)} / ask ${formatSigned(selectedFastMidEvidence.askRise)}`} />
                  <DetailCell label="采样间隔" value={selectedFastMidEvidence.elapsedMs == null ? '--' : `${Math.max(0, Math.round(selectedFastMidEvidence.elapsedMs))}ms`} />
                  {selectedIsFastReverseYesStrategy ? (
                    <DetailCell label="YES 入场限价" value={`${formatPrice(selectedFlashYesBid)} + 5c / 最高 30c`} />
                  ) : (
                    <DetailCell label="下单方式" value="GTD mid / 5 shares / 60s 撤单" />
                  )}
                </div>
              </section>
            ) : null}

            {selectedIsFastReverseYesStrategy ? (
              <section className="mt-3 rounded-lg border border-violet-100 bg-violet-50/30 p-3">
                <div className="text-sm font-semibold text-slate-950">反向 YES 执行摘要</div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <DetailCell label="YES bid（触发时）" value={formatPrice(selectedFlashYesBid)} />
                  <DetailCell label="入场限价" value={selectedReverseYesEntryLimit != null ? `bid + 5c = ${formatPrice(selectedReverseYesEntryLimit)}` : '高于 25c 门槛，不提交'} />
                  <DetailCell label="本次执行评估" value={selectedOrder ? '1 次' : '0 次'} />
                  <DetailCell label="交易所订单" value={`买 ${reverseYesEntryLegs.length} / 卖 ${reverseYesExitLegs.length}`} />
                  <DetailCell label="本次结果" value={selectedOrder ? orderReasonText(selectedOrder.reason) : '等待订单记录'} />
                  <DetailCell label="退出规则" value="成交后 180%，最高 90c 挂 GTD SELL YES" />
                </div>
              </section>
            ) : null}

            {selectedIsFastReverseYesStrategy ? (
              <section className="mt-3 rounded-lg border border-violet-100 bg-violet-50/30 p-3">
                <div className="text-sm font-semibold text-slate-950">反向 YES 订单生命周期</div>
                <p className="mt-1 text-[11px] leading-4 text-slate-500">买单任意成交后撤余量；按实际成交均价 180%，最高 90c，挂 60s GTD SELL YES。</p>
                {reverseYesOrderLegs.length ? (
                  <div className="mt-2 space-y-2">
                    {reverseYesOrderLegs.map((leg) => (
                      <div key={leg.id} className="rounded-md border border-violet-100 bg-white px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-950">{leg.leg === 'entry_buy' ? 'GTD BUY YES' : 'GTD SELL YES'}</div>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{reverseYesLegStatusText(leg.status)}</span>
                        </div>
                        <div className="mt-1 grid grid-cols-3 gap-1.5 text-[11px] text-slate-600">
                          <span>限价 {formatPrice(leg.limit_price)}</span>
                          <span>成交 {leg.filled_shares.toFixed(2)} / {leg.requested_shares.toFixed(2)}</span>
                          <span>均价 {formatPrice(leg.average_fill_price)}</span>
                        </div>
                        <div className="mt-1 truncate font-mono text-[10px] text-slate-400">{leg.exchange_order_id ?? '等待交易所返回订单号'}</div>
                        {leg.error ? <div className="mt-1 line-clamp-2 text-[10px] text-rose-700">错误：{leg.error}</div> : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-2 rounded-md border border-dashed border-violet-200 bg-white px-2.5 py-3 text-center text-[11px] text-slate-500">
                    {selectedOrder ? `本次未提交反向 YES 买单：${orderReasonText(selectedOrder.reason)}` : '尚未生成反向 YES 执行记录。'}
                  </div>
                )}
              </section>
            ) : null}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <DetailCell label="当前温度桶" value={selectedSignal.old_line_label} />
              <DetailCell label="买入目标" value={selectedIsFastReverseYesStrategy ? `YES bid ${formatPrice(selectedFlashYesBid)}` : `当前 NO ${formatPrice(selectedSignal.simulated_entry_price)}`} />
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
              {selectedIsFastReverseYesStrategy ? (
                <>
                  <DetailCell label="YES GTD 限价" value={`当前 YES bid ${formatPrice(selectedFlashYesBid)}；${selectedReverseYesEntryLimit != null ? `可挂 ${formatPrice(selectedReverseYesEntryLimit)}` : '高于 25c 门槛，不提交'}`} />
                  <DetailCell label="额外下单前纠正" value="暂无：不检查成交确认、NO bid、NO spread、下一桶或 NO ask 上限" />
                </>
              ) : (
                <>
                  <DetailCell
                    label="NO ask 上限"
                    value={`${formatPrice(selectedSignal.simulated_entry_price)} / 96c，${(selectedSignal.simulated_entry_price ?? Infinity) <= 0.96 ? '通过' : '仅模拟'}`}
                  />
                  <DetailCell
                    label="NO spread 上限"
                    value={`${formatPrice(Number.isFinite(selectedFlashNoSpread) ? selectedFlashNoSpread : null)} / 18c，${selectedFlashNoSpread != null && Number.isFinite(selectedFlashNoSpread) && selectedFlashNoSpread <= 0.18 ? '通过' : '仅模拟'}`}
                  />
                </>
              )}
              <DetailCell label={`${selectedFlash?.windowLabel ?? '--'} 前 YES`} value={formatPrice(selectedFlash?.from)} />
              <DetailCell label="当前 YES" value={formatPrice(selectedFlash?.now ?? selectedSignal.old_yes_now)} />
              <DetailCell label="后续表现" value={`30s ${formatSigned(followup30?.paper_pnl)} / 120s ${formatSigned(followup120?.paper_pnl)}`} />
              <DetailCell label="触发时间" value={formatTime(selectedSignal.triggered_at)} />
            </div>

            {selectedLookbackMarketSnapshotLines.length ? (
              <SnapshotLines
                title={`窗口起点快照（${selectedFlash?.windowLabel ?? '--'} 前）`}
                lines={selectedLookbackMarketSnapshotLines}
              />
            ) : (
              <SnapshotMissingNotice flash={selectedFlash} />
            )}
            <SnapshotLines
              title="触发时快照"
              lines={selectedMarketSnapshotLines}
              focusNoRiseLabel={selectedFlashStrategy === 'no_bid_ask_rise' || selectedIsFastMidStrategy ? selectedFocusNoRiseLabel : null}
            />

            <div className="mt-3">
              <div className="mb-2 text-xs font-semibold text-slate-700">触发条件</div>
              <div className="grid gap-2">
                {selectedRuleChecks.length ? (
                  selectedRuleChecks.map((rule, index) => (
                    <RuleCheckCard key={rule.title} index={index + 1} title={rule.title} value={rule.value} threshold={rule.threshold} />
                  ))
                ) : (
                  <span className="text-xs text-slate-500">暂无</span>
                )}
              </div>
            </div>
              </div>
          </section>
          </div>
        ) : null}

        {volatileDialogOpen ? (
          <div className="fixed inset-0 z-50 bg-slate-950/45 p-3" onClick={() => setVolatileDialogOpen(false)}>
            <section
              className="mx-auto flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-3">
                <div className="min-w-0">
                  <div className="text-base font-semibold text-slate-950">盘口异动已过滤</div>
                  <div className="mt-0.5 text-xs text-slate-500">被判定为盘口异动的目标桶，不参与闪崩信号。</div>
                </div>
                <button
                  type="button"
                  onClick={() => setVolatileDialogOpen(false)}
                  className="shrink-0 rounded-md border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 active:border-amber-200 active:text-amber-700"
                >
                  关闭
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto p-3">
                {volatileBlocked.length ? (
                  <div className="grid gap-2">
                    {volatileBlocked.map((item) => {
                      const href = polymarketEventHref(item.eventSlug)
                      return (
                        <div key={`${item.eventSlug}:${item.line}:${item.detectedAt}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                          <div className="flex min-w-0 items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold text-slate-950">{item.city} · {item.line}</div>
                              <div className="mt-1 text-xs text-slate-500">检测 {formatClockSeconds(item.detectedAt)}</div>
                            </div>
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 rounded-md border border-slate-200 p-1.5 text-slate-500 active:border-amber-200 active:text-amber-700"
                                aria-label={`打开 ${item.city} Polymarket`}
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            ) : null}
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600">
                            <span className="rounded bg-slate-50 px-2 py-1">{item.windowLabel ?? '10m'} 振幅 {formatMagnitude(item.range)}</span>
                            <span className="rounded bg-slate-50 px-2 py-1">YES mid {formatPrice(item.lowBid)} - {formatPrice(item.highBid)}</span>
                            <span className="rounded bg-slate-50 px-2 py-1">起 {formatClockSeconds(item.windowStartAt)}</span>
                            <span className="rounded bg-slate-50 px-2 py-1">止 {formatClockSeconds(item.windowEndAt)}</span>
                            <span className="col-span-2 rounded bg-slate-50 px-2 py-1">过期 {formatClockSeconds(item.expiresAt)}</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-200 px-3 py-10 text-center text-sm text-slate-500">暂无盘口异动过滤记录</div>
                )}
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  )
}
