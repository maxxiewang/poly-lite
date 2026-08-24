'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bell, ChevronDown, ExternalLink, RefreshCw } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'

type SignalStatus = 'armed' | 'submitting' | 'fak_submitted' | 'gtd_live' | 'executed' | 'weather_blocked' | 'invalidated' | 'expired' | 'failed'
type NotificationStatus = 'pending' | 'sending' | 'sent' | 'failed'
type OrderStatus = 'pending' | 'live' | 'filled' | 'cancelled' | 'failed' | 'submitted'

type Order = {
  id: number
  signal_id: number
  sequence: number
  order_type: 'FAK' | 'GTD' | 'TAKER'
  status: OrderStatus
  exchange_order_id: string | null
  execution_side: 'YES' | 'NO'
  execution_asset_id: string
  yes_bid: number | null
  yes_ask: number | null
  execution_bid: number | null
  execution_ask: number | null
  spread: number | null
  limit_price: number | null
  requested_notional_usd: number | null
  requested_shares: number | null
  filled_shares: number
  average_fill_price: number | null
  response_json: string
  error: string | null
  cancel_requested_at: string | null
  created_at: string
  updated_at: string
}

type WuBlock = {
  id: number
  weather_com_snapshot_id: number
  market_unit: 'C' | 'F'
  target_temperature: number
  target_rounded_temperature: number
  wu_forecast_high_f: number
  wu_forecast_temperature: number
  wu_rounded_temperature: number
  forecast_collected_at_utc: string
  reason: string
  created_at: string
}

type FactorSnapshot = {
  id: number
  event_type: string
  reason: string | null
  yes_bid: number | null
  yes_ask: number | null
  no_bid: number | null
  no_ask: number | null
  spread: number | null
  limit_price: number | null
  fusion_prediction_c: number | null
  metar_prediction_c: number | null
  taf_temperature_c: number | null
  wu_snapshot_id: number | null
  wu_forecast_high_f: number | null
  wu_forecast_temperature: number | null
  wu_rounded_temperature: number | null
  model_prediction_c: number | null
  model_rounded_temperature_c: number | null
  payload_json: string
  created_at: string
}

type Signal = {
  id: number
  station_icao: string
  city_name: string
  local_date: string
  strategy_version: string
  inference_id: number
  fusion_prediction_c: number
  metar_prediction_c: number
  target_temperature_c: number
  agreement_temperature_c: number | null
  wu_snapshot_id: number | null
  wu_forecast_high_f: number | null
  wu_temperature_c: number | null
  wu_rounded_temperature_c: number | null
  taf_snapshot_id: number | null
  taf_temperature_c: number | null
  taf_issue_time_utc: string | null
  model_prediction_c: number | null
  model_rounded_temperature_c: number | null
  model_prediction_route: string | null
  event_slug: string
  event_title: string
  bucket_label: string
  yes_asset_id: string
  no_asset_id: string | null
  execution_side: 'YES' | 'NO'
  execution_asset_id: string
  status: SignalStatus
  invalid_reason: string | null
  last_yes_bid: number | null
  last_yes_ask: number | null
  last_no_bid: number | null
  last_no_ask: number | null
  expires_at: string
  executed_at: string | null
  monitor_notification_status: NotificationStatus
  monitor_notification_reason: string | null
  monitor_notified_at: string | null
  created_at: string
  updated_at: string
  order_count: number
  latest_factor_snapshot: Omit<FactorSnapshot, 'payload_json'> | null
}

type SignalDetailsPayload = {
  orders: Order[]
  wu_blocks: WuBlock[]
  factor_snapshots: FactorSnapshot[]
}

type Summary = {
  signals: { total: number; active: number; executed: number; weather_blocked: number; failed: number; notified: number; notification_pending: number }
  orders: { total: number; active: number; filled: number; cancelled: number; failed: number }
  wuBlocks: number
}

type Payload = { success: boolean; page?: number; limit?: number; summary?: Summary; signals?: Signal[]; error?: string }
type DetailPayload = { success: boolean; signal?: SignalDetailsPayload; error?: string }

const PAGE_SIZE = 50

const signalLabels: Record<SignalStatus, string> = {
  armed: '等待条件', submitting: '提交中', fak_submitted: 'FAK 待确认', gtd_live: 'GTD 挂单中',
  executed: '已成交', weather_blocked: '天气拦截', invalidated: '已拦截', expired: '已到期', failed: '执行异常',
}
const signalStyles: Record<SignalStatus, string> = {
  armed: 'bg-sky-100 text-sky-800', submitting: 'bg-amber-100 text-amber-800', fak_submitted: 'bg-amber-100 text-amber-800',
  gtd_live: 'bg-indigo-100 text-indigo-800', executed: 'bg-emerald-100 text-emerald-800', invalidated: 'bg-gray-100 text-gray-700',
  weather_blocked: 'bg-amber-100 text-amber-800', expired: 'bg-gray-100 text-gray-600', failed: 'bg-rose-100 text-rose-800',
}
const orderLabels: Record<OrderStatus, string> = {
  pending: '请求已登记', submitted: '已提交', live: '挂单中', filled: '已成交', cancelled: '已撤单', failed: '失败',
}
const orderStyles: Record<OrderStatus, string> = {
  pending: 'bg-amber-100 text-amber-800', submitted: 'bg-sky-100 text-sky-800', live: 'bg-indigo-100 text-indigo-800',
  filled: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-gray-100 text-gray-700', failed: 'bg-rose-100 text-rose-800',
}
const notificationLabels: Record<NotificationStatus, string> = {
  pending: '未推送', sending: '发送中', sent: '已推送', failed: '推送失败',
}

function timestamp(value: string | null | undefined) {
  if (!value) return '--'
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ', 'T')}Z` : value
  const date = new Date(normalized)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}
function price(value: number | null | undefined) { return value == null || !Number.isFinite(value) ? '--' : `${(value * 100).toFixed(1)}¢` }
function temp(value: number) { return `${value.toFixed(1)}°C` }
function snapshotTemp(value: number | null | undefined, unit = 'C') { return value == null || !Number.isFinite(value) ? '--' : `${value.toFixed(1)}°${unit}` }
function truncate(value: string | null, head = 8) { return value ? `${value.slice(0, head)}…${value.slice(-4)}` : '--' }

const snapshotEventLabels: Record<string, string> = {
  signal_created: '信号产生', source_refreshed: '数据源更新', waiting: '等待条件', weather_blocked: '天气拦截', duplicate_exposure_blocked: '重复仓位拦截',
  higher_yes_gate_blocked: '历史：相邻高温档拦截', target_yes_rank_blocked: '目标 YES 热度拦截',
  city_day_bucket_blocked: '历史：城市当日档位锁拦截',
  city_day_filled_exposure_blocked: '城市当日真实成交拦截',
  gtd_submission_requested: '提交 GTD', gtd_live: 'GTD 挂单', gtd_filled: '订单成交', gtd_cancelled: 'GTD 撤单',
  gtd_partially_filled_cancelled: '部分成交', gtd_rejected_retrying: '交易所拒绝，自动重试',
  gtd_submission_failed: '下单失败', gtd_submission_unconfirmed: '下单待确认',
  gtd_cancel_unconfirmed: '撤单待确认', gtd_cancel_failed: '撤单失败', signal_expired: '信号到期',
  no_taker_submission_requested: 'NO 扫单提交', no_taker_filled: 'NO 扫单成交', no_taker_zero_fill: 'NO 扫单零成交', no_taker_submission_failed: 'NO 扫单失败',
  signal_invalidated: '信号失效', signal_armed: '回到等待',
}
function snapshotEventLabel(eventType: string) { return snapshotEventLabels[eventType] ?? eventType }

function readableReason(reason: string | null | undefined) {
  if (!reason) return '暂无补充原因'
  if (reason.includes('target_yes_bid_not_third_or_later') || reason.includes('target_yes_rank_blocked')) {
    return '目标 YES bid 位列市场前二热门档；策略只允许第三热门及以后，因此不下单。'
  }
  if (reason.includes('no_execution_price_outside_signal_range')) {
    return 'NO 盘口已超出 50¢–95¢ 的可执行区间，通常表示市场接近结算；不构成交易信号。'
  }
  if (reason.includes('city_day_filled_exposure')) {
    return '该城市当天已有真实成交，策略拒绝在同一天再次建立温度档仓位。'
  }
  if (reason.includes('city_day_bucket_locked')) {
    return '历史版本按首次下单资格锁定城市当日档位；当前版本已改为只有真实成交才触发拦截。'
  }
  if (reason.includes('gtd_submission_failed') && reason.includes('Could not create api key')) {
    return '交易所认证在发送订单前失败，未创建交易所订单；认证修复后会按当前策略条件重新评估。'
  }
  if (reason.includes('no_bid_moved_up_reprice') && reason.includes('UnexpectedResponseError')) {
    return 'NO bid 上升后准备撤旧单重挂，但交易所订单查询返回空结果；为避免重复下单，已停止自动操作。'
  }
  if (reason.includes('no_bid_moved_up_reprice') && reason.includes('gtd_cancel_failed')) {
    return 'NO bid 上升后准备撤旧单重挂，但撤单终态未确认；为避免重复下单，已停止自动操作。'
  }
  if (reason.includes('cancellation_acknowledgement_missing')) return '交易所撤单响应没有确认该订单，策略已停止自动操作。'
  if (reason.includes('cancellation_state_unconfirmed') || reason.includes('gtd_cancel_unconfirmed')) return '撤单后的订单终态未确认，策略已停止自动操作。'
  if (reason.includes('gtd_not_open_without_matching_trades')) return '订单已不在挂单列表，但未找到关联成交记录；策略已停止自动操作。'
  if (reason.includes('market_day_expired') || reason.includes('signal_expired')) return '对应交易日已结束，信号不再执行。'
  return reason
}

export function ModelAgreementPageClient({ mobile = false }: { mobile?: boolean }) {
  const [signals, setSignals] = useState<Signal[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [stationFilter, setStationFilter] = useState('')
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set())
  const [detailsBySignal, setDetailsBySignal] = useState<Record<number, SignalDetailsPayload>>({})
  const [detailLoading, setDetailLoading] = useState<Set<number>>(() => new Set())

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/model-agreement/signals?limit=${PAGE_SIZE}&page=${page}`, { cache: 'no-store' })
      const payload = await response.json() as Payload
      if (!response.ok || !payload.success) throw new Error(payload.error || '无法加载三源保守下限交易记录')
      setSignals(payload.signals ?? [])
      setSummary(payload.summary ?? null)
      setExpanded(new Set())
      setDetailsBySignal({})
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [page])

  useEffect(() => {
    void load()
  }, [load])

  const stations = useMemo(() => Array.from(new Set(signals.map((signal) => signal.station_icao))).sort(), [signals])
  const filtered = useMemo(() => signals.filter((signal) => {
    if (statusFilter && signal.status !== statusFilter) return false
    if (stationFilter && signal.station_icao !== stationFilter) return false
    return true
  }), [signals, stationFilter, statusFilter])

  const loadDetails = useCallback(async (id: number) => {
    setDetailLoading((current) => new Set(current).add(id))
    try {
      const response = await fetch(`/api/model-agreement/signals/${id}`, { cache: 'no-store' })
      const payload = await response.json() as DetailPayload
      if (!response.ok || !payload.success || !payload.signal) throw new Error(payload.error || '无法加载信号详情')
      setDetailsBySignal((current) => ({ ...current, [id]: payload.signal! }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载详情失败')
    } finally {
      setDetailLoading((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
  }, [])

  const toggle = (id: number) => {
    const shouldOpen = !expanded.has(id)
    setExpanded((current) => {
      const next = new Set(current)
      if (shouldOpen) next.add(id)
      else next.delete(id)
      return next
    })
    if (shouldOpen && !detailsBySignal[id] && !detailLoading.has(id)) void loadDetails(id)
  }

  const totalPages = Math.max(1, Math.ceil((summary?.signals.total ?? 0) / PAGE_SIZE))

  const content = <div className={`mx-auto w-full max-w-7xl ${mobile ? 'px-3 py-3' : 'px-5 py-4'}`}>
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className={`${mobile ? 'text-lg' : 'text-xl'} font-semibold text-gray-950`}>三源保守下限交易</h1>
        <p className="mt-1 max-w-3xl text-xs text-gray-500">取 WU / TAF / 模型的最低值 T，买入 T-1 档 NO；目标 YES bid 须在第三热门及以后，NO 价格须在 50¢–95¢ 之间。</p>
      </div>
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60">
        <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新
      </button>
    </header>

    {error ? <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div> : null}

    <section className={`mb-4 flex flex-wrap items-stretch overflow-hidden rounded-lg border border-gray-200 bg-white ${mobile ? 'divide-x-0 divide-y' : 'divide-x'}`}>
      <CompactMetric label="信号" value={summary?.signals.total ?? 0} />
      <CompactMetric label="活跃" value={summary?.signals.active ?? 0} tone="blue" />
      <CompactMetric label="已成交" value={summary?.signals.executed ?? 0} tone="green" />
      <CompactMetric label="订单动作" value={summary?.orders.total ?? 0} />
      <CompactMetric label="执行异常 / 待确认" value={(summary?.signals.failed ?? 0) + (summary?.orders.failed ?? 0)} tone="rose" />
    </section>

    <section className="mt-4 overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3">
        <div><h2 className="text-sm font-semibold text-gray-900">信号与执行记录</h2><p className="mt-1 text-xs text-gray-500">折叠行展示当前目标与最新动作；展开后查看订单和执行轨迹。</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={stationFilter} onChange={(event) => setStationFilter(event.target.value)} className="h-8 rounded-md border border-gray-200 bg-white px-2 text-xs text-gray-700 outline-none focus:border-teal-500">
            <option value="">全部站点</option>{stations.map((station) => <option key={station} value={station}>{station}</option>)}
          </select>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-8 rounded-md border border-gray-200 bg-white px-2 text-xs text-gray-700 outline-none focus:border-teal-500">
            <option value="">全部状态</option>{Object.entries(signalLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <span className="text-xs text-gray-500">{filtered.length}/{signals.length} 条</span>
        </div>
      </div>

      <div className="divide-y divide-gray-100">
        {filtered.map((signal) => {
          const isExpanded = expanded.has(signal.id)
          const notificationTone = signal.monitor_notification_status === 'sent' ? 'text-emerald-700' : signal.monitor_notification_status === 'failed' ? 'text-rose-700' : 'text-amber-700'
          const latest = signal.latest_factor_snapshot
          const rawReason = signal.invalid_reason || latest?.reason || signal.monitor_notification_reason || null
          const latestReason = rawReason ? readableReason(rawReason) : `订单动作 ${signal.order_count} 条`
          return <article key={signal.id} className="bg-white">
            <div role="button" tabIndex={0} onClick={() => toggle(signal.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') toggle(signal.id) }} className="grid w-full cursor-pointer gap-3 px-4 py-3 text-left hover:bg-gray-50 lg:grid-cols-[150px_1.1fr_1.45fr_1.25fr_36px] lg:items-center">
              <div><div className="text-xs text-gray-500">{timestamp(signal.created_at)}</div><div className="mt-1 font-mono text-xs font-semibold text-gray-900">#{signal.id} · {signal.station_icao}</div></div>
              <div className="min-w-0"><div className="font-semibold text-gray-950">{signal.city_name}</div><a href={`https://polymarket.com/event/${signal.event_slug}`} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-xs text-teal-700 hover:underline">{signal.bucket_label}<ExternalLink className="h-3 w-3 shrink-0" /></a></div>
              <div className="min-w-0 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-gray-600"><div className="flex items-center justify-between gap-2"><span className="font-medium text-slate-800">{latest ? snapshotEventLabel(latest.event_type) : '当前信号'}</span>{latest ? <span className="shrink-0 text-[10px] text-gray-400">{timestamp(latest.created_at)}</span> : null}</div><div className="mt-1">WU / TAF / 模型：<b className="text-gray-900">{snapshotTemp(signal.wu_rounded_temperature_c)} / {snapshotTemp(signal.taf_temperature_c)} / {snapshotTemp(signal.model_rounded_temperature_c)}</b></div><div className="mt-1"><b className="text-gray-900">{snapshotTemp(signal.target_temperature_c)} NO</b> 执行：<b>{price(latest?.no_bid ?? signal.last_no_bid)} / {price(latest?.no_ask ?? signal.last_no_ask)}</b>{latest?.limit_price != null ? <> · 挂 <b>{price(latest.limit_price)}</b></> : null}</div></div>
              <div className="min-w-0 text-xs"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className={`rounded px-1.5 py-0.5 font-medium ${signalStyles[signal.status]}`}>{signalLabels[signal.status]}</span><span className={`flex items-center gap-1 ${notificationTone}`}><Bell className="h-3.5 w-3.5" />{notificationLabels[signal.monitor_notification_status]}</span></div><div className="mt-1.5 line-clamp-2 leading-5 text-gray-600" title={rawReason || undefined}>{latestReason}</div></div>
              <button type="button" aria-label={isExpanded ? '收起订单动作' : '展开订单动作'} onClick={(event) => { event.stopPropagation(); toggle(signal.id) }} className="inline-flex h-8 w-8 items-center justify-center rounded text-gray-400 hover:bg-gray-100"><ChevronDown className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} /></button>
            </div>
            {isExpanded ? detailsBySignal[signal.id]
              ? <SignalDetails signal={signal} details={detailsBySignal[signal.id]} />
              : <div className="border-t border-gray-100 bg-slate-50 px-4 py-5 text-center text-xs text-gray-500">{detailLoading.has(signal.id) ? '正在加载审计详情…' : '详情加载失败，请收起后重试。'}</div>
              : null}
          </article>
        })}
        {!filtered.length ? <div className="px-4 py-14 text-center text-sm text-gray-400">{loading ? '正在加载…' : '没有符合筛选条件的三源保守下限信号'}</div> : null}
      </div>
      <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-600">
        <span>第 {page}/{totalPages} 页 · 共 {summary?.signals.total ?? 0} 条</span>
        <div className="flex gap-2">
          <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={loading || page <= 1} className="h-8 rounded-md border border-gray-200 bg-white px-3 font-medium disabled:opacity-50">上一页</button>
          <button type="button" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={loading || page >= totalPages} className="h-8 rounded-md border border-gray-200 bg-white px-3 font-medium disabled:opacity-50">下一页</button>
        </div>
      </div>
    </section>
  </div>

  return mobile ? content : <PCLayout>{content}</PCLayout>
}

function SignalDetails({ signal, details }: { signal: Signal; details: SignalDetailsPayload }) {
  return <div className="border-t border-gray-100 bg-slate-50/70 px-4 py-4">
    <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
      <Info label="目标市场" value={`${signal.local_date} · ${signal.bucket_label}`} />
      <Info label="执行方向 / Asset" value={`${signal.execution_side} · ${truncate(signal.execution_asset_id, 12)}`} title={signal.execution_asset_id} mono />
      <Info label="Bark" value={`${notificationLabels[signal.monitor_notification_status]} · ${timestamp(signal.monitor_notified_at)}`} hint={signal.monitor_notification_reason} />
      <Info
        label="信号结果"
        value={signalLabels[signal.status]}
        hint={signal.invalid_reason ? readableReason(signal.invalid_reason) : `到期 ${timestamp(signal.expires_at)}`}
      />
    </div>
    <FactorSnapshots signal={signal} snapshots={details.factor_snapshots} />
    {details.wu_blocks.length ? <div className="mt-4 overflow-x-auto rounded-md border border-amber-200 bg-amber-50/50">
      <table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-amber-50 text-amber-900"><tr><th className="px-3 py-2 font-medium">WU 拦截时间</th><th className="px-3 py-2 font-medium">目标（取整）</th><th className="px-3 py-2 font-medium">WU 预测（取整）</th><th className="px-3 py-2 font-medium">WU 快照</th><th className="px-3 py-2 font-medium">原因</th></tr></thead><tbody className="divide-y divide-amber-100">{details.wu_blocks.map((block) => <tr key={block.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{timestamp(block.created_at)}</td><td className="px-3 py-2.5">{block.target_temperature.toFixed(1)}°{block.market_unit} → <b>{block.target_rounded_temperature}°{block.market_unit}</b></td><td className="px-3 py-2.5">{block.wu_forecast_temperature.toFixed(1)}°{block.market_unit} → <b>{block.wu_rounded_temperature}°{block.market_unit}</b><div className="mt-1 text-gray-400">原始 {block.wu_forecast_high_f.toFixed(1)}°F</div></td><td className="px-3 py-2.5">#{block.weather_com_snapshot_id}<div className="mt-1 text-gray-400">{timestamp(block.forecast_collected_at_utc)}</div></td><td className="max-w-[340px] break-words px-3 py-2.5 text-amber-900">{block.reason}</td></tr>)}</tbody></table>
    </div> : null}
    <div className="mt-4 overflow-x-auto rounded-md border border-gray-200 bg-white">
      <table className="w-full min-w-[980px] text-left text-xs">
        <thead className="bg-gray-50 text-gray-500"><tr><th className="px-3 py-2 font-medium">动作时间</th><th className="px-3 py-2 font-medium">序号 / 类型</th><th className="px-3 py-2 font-medium">动作结果</th><th className="px-3 py-2 font-medium">下单盘口</th><th className="px-3 py-2 font-medium">请求</th><th className="px-3 py-2 font-medium">成交</th><th className="px-3 py-2 font-medium">交易所订单</th><th className="px-3 py-2 font-medium">错误 / 撤单</th></tr></thead>
        <tbody className="divide-y divide-gray-100">{details.orders.map((order) => <tr key={order.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{timestamp(order.created_at)}</td><td className="whitespace-nowrap px-3 py-2.5 font-medium">#{order.sequence} · {order.order_type} · BUY {order.execution_side}</td><td className="px-3 py-2.5"><span className={`rounded px-2 py-1 font-medium ${orderStyles[order.status]}`}>{orderLabels[order.status]}</span></td><td className="whitespace-nowrap px-3 py-2.5"><b>{order.execution_side}</b> {price(order.execution_bid)} / {price(order.execution_ask)}<div className="mt-1 text-gray-400">YES 旁路 {price(order.yes_bid)} / {price(order.yes_ask)}</div></td><td className="whitespace-nowrap px-3 py-2.5">{order.order_type === 'FAK' ? `$${order.requested_notional_usd?.toFixed(2) ?? '--'}` : `${order.requested_shares?.toFixed(2) ?? '--'} shares @ ${price(order.limit_price)}`}<div className="mt-1 text-gray-400">约 ${order.requested_notional_usd?.toFixed(2) ?? '--'}</div></td><td className="whitespace-nowrap px-3 py-2.5">{order.filled_shares.toFixed(2)} shares<div className="mt-1 text-gray-400">均价 {price(order.average_fill_price)}</div></td><td className="px-3 py-2.5 font-mono text-[11px]" title={order.exchange_order_id || ''}>{truncate(order.exchange_order_id)}</td><td className="max-w-[260px] px-3 py-2.5"><div className="break-words text-rose-700" title={order.error || undefined}>{order.error ? readableReason(order.error) : '--'}</div>{order.cancel_requested_at ? <div className="mt-1 text-gray-500">撤单 {timestamp(order.cancel_requested_at)}</div> : null}{order.response_json && order.response_json !== '{}' ? <details className="mt-1"><summary className="cursor-pointer text-gray-500">交易所响应</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-2 text-[10px]">{order.response_json}</pre></details> : null}</td></tr>)}{!details.orders.length ? <tr><td colSpan={8} className="px-3 py-8 text-center text-gray-400">尚未执行下单动作；当前原因：{readableReason(signal.monitor_notification_reason || signal.invalid_reason || '等待交易条件')}</td></tr> : null}</tbody>
      </table>
    </div>
  </div>
}

function FactorSnapshots({ signal, snapshots }: { signal: Signal; snapshots: FactorSnapshot[] }) {
  const [showAll, setShowAll] = useState(false)
  if (!snapshots.length) return <div className="mt-4 rounded-md border border-dashed border-gray-300 bg-white px-3 py-3 text-xs text-gray-500">该信号创建于全要素审计上线前，暂无历史快照；后续新信号与动作会自动记录。</div>

  const visibleSnapshots = showAll ? snapshots : snapshots.slice(0, 12)

  return <section className="mt-4 rounded-md border border-slate-200 bg-white">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
      <div><h3 className="text-xs font-semibold text-slate-900">执行轨迹</h3><p className="mt-0.5 text-[11px] text-slate-500">最近 {Math.min(12, snapshots.length)} 条 / 共 {snapshots.length} 条，完整数据可单独展开。</p></div>
      {snapshots.length > 12 ? <button type="button" onClick={() => setShowAll((current) => !current)} className="h-7 rounded border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50">{showAll ? '收起' : `查看全部 ${snapshots.length} 条`}</button> : null}
    </div>
    <div className={`${showAll ? 'max-h-[520px] overflow-auto' : ''} divide-y divide-slate-100`}>
      <div className="hidden grid-cols-[140px_100px_110px_190px_190px_minmax(220px,1fr)] gap-3 bg-slate-50 px-3 py-1.5 text-[10px] font-medium text-slate-400 xl:grid"><span>时间</span><span>动作</span><span>目标</span><span>WU / TAF / 模型</span><span>NO 盘口 / 挂价</span><span>结果</span></div>
      {visibleSnapshots.map((snapshot) => <div key={snapshot.id} className="grid gap-x-3 gap-y-1 px-3 py-2.5 text-xs text-gray-700 xl:grid-cols-[140px_100px_110px_190px_190px_minmax(220px,1fr)] xl:items-start">
        <div className="whitespace-nowrap text-gray-500">{timestamp(snapshot.created_at)}<span className="ml-1.5 font-mono text-[10px] text-gray-300">#{snapshot.id}</span></div>
        <b className="text-slate-900">{snapshotEventLabel(snapshot.event_type)}</b>
        <div><b className="text-slate-900">{snapshotTemp(signal.target_temperature_c)} NO</b></div>
        <div><span className="text-[10px] text-gray-400 xl:hidden">三源 </span><b>{snapshotTemp(snapshot.wu_rounded_temperature)} / {snapshotTemp(snapshot.taf_temperature_c)} / {snapshotTemp(snapshot.model_rounded_temperature_c)}</b></div>
        <div><span className="text-[10px] text-gray-400 xl:hidden">NO </span><b>{price(snapshot.no_bid)} / {price(snapshot.no_ask)}</b>{snapshot.limit_price != null ? <> · 挂 <b>{price(snapshot.limit_price)}</b></> : null}</div>
        <div className="min-w-0 break-words text-gray-600" title={snapshot.reason || undefined}>{snapshot.reason ? readableReason(snapshot.reason) : '--'}<details className="mt-0.5"><summary className="cursor-pointer text-[10px] text-gray-400">原始数据</summary><pre className="mt-1 max-h-44 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-[10px] text-gray-600">{snapshot.payload_json}</pre></details></div>
      </div>)}
    </div>
  </section>
}

function CompactMetric({ label, value, tone = 'gray' }: { label: string; value: number; tone?: 'gray' | 'green' | 'blue' | 'rose' }) {
  const color = tone === 'green' ? 'text-emerald-700' : tone === 'blue' ? 'text-sky-700' : tone === 'rose' ? 'text-rose-700' : 'text-gray-900'
  return <div className="min-w-[104px] flex-1 px-4 py-2.5"><div className="text-[11px] text-gray-500">{label}</div><div className={`mt-0.5 text-lg font-semibold ${color}`}>{value}</div></div>
}

function Info({ label, value, hint, title, mono = false }: { label: string; value: string; hint?: string | null; title?: string; mono?: boolean }) {
  return <div className="rounded-md border border-gray-200 bg-white px-3 py-2"><div className="text-[11px] text-gray-500">{label}</div><div title={title} className={`mt-1 truncate font-medium text-gray-900 ${mono ? 'font-mono text-[11px]' : ''}`}>{value}</div>{hint ? <div className="mt-1 break-words text-[11px] text-gray-500">{hint}</div> : null}</div>
}
