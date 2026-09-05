'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bell, ChevronDown, ExternalLink, Pause, Play, RefreshCw, ShieldAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'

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

type FuseOrder = {
  id: number
  exit_id: number
  stage: 'GTD' | 'FAK'
  attempt: number
  order_id: string | null
  requested_size: number
  filled_size: number
  remaining_size: number
  best_bid: number | null
  best_ask: number | null
  limit_price: number | null
  response_json: string
  error: string | null
  created_at: string
}

type FuseExitStatus = 'exiting' | 'completed' | 'partial' | 'failed' | 'shadow' | 'dust'
type ReverseYesStatus = 'armed' | 'entry_submitting' | 'entry_live' | 'entry_filled' | 'exit_submitting' | 'exit_live' | 'completed' | 'blocked' | 'expired' | 'failed' | 'shadow'

type ReverseYesOrder = {
  id: number
  reverse_signal_id: number
  parent_order_id: number | null
  leg: 'entry_buy' | 'exit_sell'
  stage: 'GTD' | 'TAKER'
  attempt: number
  side: 'BUY' | 'SELL'
  token_id: string
  exchange_order_id: string | null
  status: 'pending' | 'live' | 'filled' | 'cancelled' | 'failed'
  best_bid: number | null
  best_ask: number | null
  limit_price: number
  requested_shares: number
  filled_shares: number
  average_fill_price: number | null
  remaining_shares: number
  expiration_at: string | null
  cancel_requested_at: string | null
  response_json: string
  error: string | null
  created_at: string
  updated_at: string
}

type ReverseYesSignal = {
  id: number
  fuse_exit_id: number
  source_signal_id: number | null
  entry_model_prediction_c: number
  entry_model_rounded_c: number
  trigger_model_prediction_c: number
  trigger_model_rounded_c: number
  model_prediction_route: string | null
  entry_ask_cap: number
  base_shares: number
  min_notional_usd: number
  exit_multiplier: number
  status: ReverseYesStatus
  entry_attempts: number
  filled_shares: number
  entry_average_price: number | null
  exit_target_price: number | null
  reason: string | null
  error: string | null
  created_at: string
  updated_at: string
  orders: ReverseYesOrder[]
}

type FuseExit = {
  id: number
  event_id: number
  event_slug: string
  station_icao: string
  city_name: string
  metar_observed_at: string
  metar_raw: string
  abnormal_codes: string
  weather_source?: 'METAR' | 'SPECI' | 'TAF' | null
  trigger_type?: 'abnormal_weather' | 'speci_impact' | 'signal_condition_invalidated'
  trigger_reason?: string | null
  trigger_snapshot_json?: string
  asset_id: string
  condition_id: string
  initial_size: number
  remaining_size: number
  passive_attempts: number
  fak_attempts: number
  status: FuseExitStatus
  reason: string | null
  error: string | null
  created_at: string
  updated_at: string
  orders: FuseOrder[]
  signal_id?: number | null
  local_date?: string | null
  bucket_label?: string | null
  reverse_yes?: ReverseYesSignal | null
}

type ConditionTriggerSnapshot = {
  evaluatedAt?: string
  reason?: string
  position?: {
    size?: number
    averagePrice?: number
    currentPrice?: number
    bucketLabel?: string
  }
  linkedSignal?: {
    wuTemperatureC?: number | null
    wuRoundedTemperatureC?: number | null
    tafTemperatureC?: number | null
    modelPredictionC?: number | null
    modelRoundedTemperatureC?: number | null
    floorTemperatureC?: number | null
    targetTemperatureC?: number | null
  } | null
  current?: {
    wuTemperatureC?: number | null
    wuRoundedTemperatureC?: number | null
    tafTemperatureC?: number | null
    modelPredictionC?: number | null
    modelRoundedTemperatureC?: number | null
    modelPredictionRoute?: string | null
    fusionPredictionC?: number | null
    metarPredictionC?: number | null
    condition?: {
      floorTemperatureC?: number | null
      currentTargetTemperatureC?: number | null
      marketFloorTemperature?: number | null
      bucketUpperExclusive?: number | null
      marketUnit?: 'C' | 'F' | null
      reason?: string
    }
  }
  market?: {
    lineLabel?: string
    yesQuote?: { bestBid?: number | null; bestAsk?: number | null } | null
    noQuote?: { bestBid?: number | null; bestAsk?: number | null } | null
  }
}

type WeatherFuseEvent = {
  event_id: number
  event_slug: string
  station_icao: string
  city_name: string
  metar_observed_at: string
  metar_raw: string
  abnormal_codes: string
  weather_source: 'METAR' | 'SPECI' | 'TAF' | null
  local_date: string | null
  trigger_type: 'abnormal_weather' | 'speci_impact'
  trigger_reason: string | null
  created_at: string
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
  weather_reviews: Array<import('@/database/repositories/weather-entry-review-repository').EntryReview & { events: unknown[] }>
  orders: Array<Order & { weather_review_id: number | null }>
  wu_blocks: WuBlock[]
  factor_snapshots: FactorSnapshot[]
  fuse_exits: FuseExit[]
}

type Summary = {
  signals: { total: number; active: number; executed: number; weather_blocked: number; failed: number; notified: number; notification_pending: number }
  orders: { total: number; active: number; filled: number; cancelled: number; failed: number }
  wuBlocks: number
}

type Payload = { success: boolean; page?: number; limit?: number; summary?: Summary; signals?: Signal[]; error?: string }
type DetailPayload = { success: boolean; signal?: SignalDetailsPayload; error?: string }
type FuseSummary = { total: number; exiting: number; completed: number; attention: number; shadow: number; locked: number }
type FusePayload = { success: boolean; page?: number; limit?: number; summary?: FuseSummary; exits?: FuseExit[]; eventFuses?: WeatherFuseEvent[]; error?: string }
type FuseControlPayload = { success: boolean; sellEnabled?: boolean; sellControlUpdatedAt?: string | null; error?: string }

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
const orderTypeLabels: Record<Order['order_type'], string> = {
  FAK: 'FAK', GTD: 'GTD', TAKER: 'TAKER（主动扫单）',
}
const orderStyles: Record<OrderStatus, string> = {
  pending: 'bg-amber-100 text-amber-800', submitted: 'bg-sky-100 text-sky-800', live: 'bg-indigo-100 text-indigo-800',
  filled: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-gray-100 text-gray-700', failed: 'bg-rose-100 text-rose-800',
}
const notificationLabels: Record<NotificationStatus, string> = {
  pending: '未推送', sending: '发送中', sent: '已推送', failed: '推送失败',
}
const fuseStatusLabels: Record<FuseExitStatus, string> = {
  exiting: '熔断退出中', completed: '已全部退出', partial: '部分退出', failed: '熔断异常', shadow: '影子记录', dust: '剩余碎仓',
}
const fuseStatusStyles: Record<FuseExitStatus, string> = {
  exiting: 'bg-amber-100 text-amber-800', completed: 'bg-emerald-100 text-emerald-800', partial: 'bg-orange-100 text-orange-800',
  failed: 'bg-rose-100 text-rose-800', shadow: 'bg-gray-100 text-gray-600', dust: 'bg-orange-100 text-orange-800',
}

function fuseExitStatusLabel(exit: FuseExit) {
  if (exit.reason === 'manual_trading_control') return '人工托管'
  return exit.reason === 'manual_sell_paused' ? '卖出已暂停' : fuseStatusLabels[exit.status]
}

function fuseExitStatusStyle(exit: FuseExit) {
  return exit.reason === 'manual_sell_paused' || exit.reason === 'manual_trading_control'
    ? 'bg-amber-100 text-amber-800'
    : fuseStatusStyles[exit.status]
}

function fuseExitReason(exit: FuseExit) {
  if (exit.reason === 'manual_trading_control') return '该市场已人工托管，批量程序未提交 SELL'
  return exit.reason === 'manual_sell_paused'
    ? '前端已暂停熔断卖出，未向交易所提交 SELL'
    : exit.error || exit.reason || `GTD ${exit.passive_attempts} 次 · FAK ${exit.fak_attempts} 次`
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

function weatherCodeChinese(rawCode: string) {
  const code = rawCode.trim().toUpperCase()
  if (code === 'SPECI_MODEL_BUCKET_SHIFT') return 'SPECI导致模型跨档'
  if (code === 'SPECI_FREQUENCY') return '当日频繁SPECI'
  const intensity = code.startsWith('+') ? '强' : code.startsWith('-') ? '轻微' : ''
  const normalized = code.replace(/^[+-]/, '')
  const phenomena: Record<string, string> = {
    RA: '雨', SN: '雪', PL: '冰粒', GR: '冰雹', GS: '小冰雹或霰', UP: '未知降水',
  }
  const joined = (suffix: string) => (suffix.match(/.{2}/g) ?? []).map((part) => phenomena[part] ?? part).join('、')
  if (normalized.startsWith('TS')) {
    const precipitation = joined(normalized.slice(2))
    return `${intensity}雷暴${precipitation ? `伴${precipitation}` : ''}`
  }
  if (normalized.startsWith('SH')) {
    const precipitation = joined(normalized.slice(2))
    if (precipitation === '雨') return `${intensity}阵雨`
    if (precipitation === '雪') return `${intensity}阵雪`
    return `${intensity}阵性${precipitation || '降水'}`
  }
  if (normalized === 'RA') return `${intensity || ''}雨`
  if (normalized === 'SQ') return '飑'
  if (normalized === 'FC') return '漏斗云或龙卷'
  if (normalized === 'GR') return '冰雹'
  if (normalized === 'GS') return '小冰雹或霰'
  return '异常天气'
}
const reverseYesStatusLabels: Record<ReverseYesStatus, string> = {
  armed: '等待入场', entry_submitting: '提交买单', entry_live: 'BUY 挂单中', entry_filled: 'BUY 已成交',
  exit_submitting: '提交卖单', exit_live: 'SELL 挂单中', completed: '卖出完成', blocked: '价格等待',
  expired: '已到期', failed: '需要处理', shadow: '影子记录',
}
const reverseYesStatusStyles: Record<ReverseYesStatus, string> = {
  armed: 'bg-violet-100 text-violet-700', entry_submitting: 'bg-amber-100 text-amber-700',
  entry_live: 'bg-indigo-100 text-indigo-700', entry_filled: 'bg-sky-100 text-sky-700',
  exit_submitting: 'bg-amber-100 text-amber-700', exit_live: 'bg-teal-100 text-teal-700',
  completed: 'bg-emerald-100 text-emerald-700', blocked: 'bg-gray-100 text-gray-600',
  expired: 'bg-gray-100 text-gray-500', failed: 'bg-rose-100 text-rose-700', shadow: 'bg-gray-100 text-gray-500',
}

function formatWeatherCodes(rawCodes: string | null | undefined) {
  const codes = (rawCodes ?? '').split(',').map((item) => item.trim()).filter(Boolean)
  return codes.length ? codes.map((code) => `${code}（${weatherCodeChinese(code)}）`).join('、') : '--'
}

function parseConditionTriggerSnapshot(exit: FuseExit): ConditionTriggerSnapshot | null {
  if (exit.trigger_type !== 'signal_condition_invalidated' || !exit.trigger_snapshot_json) return null
  try {
    const parsed = JSON.parse(exit.trigger_snapshot_json) as unknown
    return parsed && typeof parsed === 'object' ? parsed as ConditionTriggerSnapshot : null
  } catch {
    return null
  }
}

const snapshotEventLabels: Record<string, string> = {
  signal_created: '信号产生', source_refreshed: '数据源更新', waiting: '等待条件', weather_blocked: '天气拦截', duplicate_exposure_blocked: '重复仓位拦截',
  higher_yes_gate_blocked: '历史：相邻高温档拦截', target_yes_rank_blocked: '历史：目标 YES 排名拦截',
  target_yes_gap_blocked: '目标 YES 价差拦截', no_execution_price_blocked: 'NO 价格拦截',
  city_day_bucket_blocked: '历史：城市当日档位锁拦截',
  city_day_filled_exposure_blocked: '城市当日真实成交拦截',
  gtd_submission_requested: '提交 GTD', gtd_live: 'GTD 挂单', gtd_filled: '订单成交', gtd_cancelled: 'GTD 撤单',
  gtd_partially_filled_cancelled: '部分成交', gtd_rejected_retrying: '交易所拒绝，自动重试',
  gtd_submission_failed: '下单失败', gtd_submission_unconfirmed: '下单待确认',
  gtd_cancel_unconfirmed: '撤单待确认', gtd_cancel_failed: '撤单失败', signal_expired: '信号到期',
  gtd_recovery_check_pending: '交易所复核', gtd_recovery_open_order_found: '复核：仍有挂单',
  gtd_recovery_position_found: '复核：检测到持仓', gtd_recovery_fill_confirmed: '复核：成交确认',
  gtd_recovery_rearmed: '撤单异常已恢复',
  no_taker_submission_requested: 'NO 扫单提交', no_taker_ask_cap_blocked: 'NO 扫单价格拦截', no_taker_filled: 'NO 扫单成交', no_taker_zero_fill: 'NO 扫单零成交', no_taker_rejected_retrying: 'NO 扫单被拒，自动重试', no_taker_submission_failed: 'NO 扫单失败',
  abnormal_weather_event_fused: '异常天气熔断', signal_invalidated: '信号失效', signal_armed: '回到等待',
}
function snapshotEventLabel(eventType: string) { return snapshotEventLabels[eventType] ?? eventType }

function readableReason(reason: string | null | undefined) {
  if (!reason) return '暂无补充原因'
  if (reason.includes('交易所连续复核确认零成交且无挂单、无持仓') || reason.includes('gtd_recovery_confirmed_no_exposure')) {
    return '原撤单接口异常，但交易所已连续确认无挂单、无成交、无持仓；允许按当前条件重新评估。'
  }
  if (reason.includes('gtd_cancel_failed')) {
    return '撤单接口或订单状态查询发生异常；系统正在复核活动订单、成交和持仓，确认无风险后将自动恢复。'
  }
  if (reason.includes('cancellation_acknowledgement_missing') || reason.includes('cancellation_state_unconfirmed')
    || reason.includes('gtd_cancel_unconfirmed') || reason.includes('gtd_not_open_without_matching_trades')) {
    return '撤单终态暂未确认；系统正在复核活动订单、成交和持仓，确认无风险后将自动恢复。'
  }
  if (reason.includes('target_yes_bid_not_third_or_later') || reason.includes('target_yes_rank_blocked')) {
    return '历史策略：目标 YES bid 位列市场前二热门档，因此未下单。'
  }
  if (reason.includes('target_yes_bid_gap_below_10c') || reason.includes('target_yes_gap_blocked')) {
    return '目标 YES bid 与市场最高 YES bid 的差值不足 10¢，因此不下单。'
  }
  if (reason.includes('no_execution_price_outside_signal_range')) {
    return 'NO 可执行价格必须严格低于 95¢；达到或超过上限时不构成交易信号。'
  }
  if (reason.includes('no_taker_ask_cap_blocked')) {
    return 'NO ask 已达到或超过 90¢，禁止主动扫单，继续使用被动 GTD 等待。'
  }
  if (reason.includes('gtd_order_record_missing_needs_manual_review')) {
    return '本地缺少原 GTD 订单记录，无法确认是否成交；系统已停止继续下单，需要人工核对交易所订单和持仓。'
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
  if (reason.includes('abnormal_weather_event_fused')) return '机场异常天气或 SPECI 冲击已触发城市当日熔断，禁止继续买入并启动持仓退出。'
  if (reason.includes('market_day_expired') || reason.includes('signal_expired')) return '对应交易日已结束，信号不再执行。'
  return reason
}

export function ModelAgreementPageClient({ mobile = false, section = 'signals' }: { mobile?: boolean; section?: 'signals' | 'fuses' }) {
  const router = useRouter()
  const isFusePage = section === 'fuses'
  const [signals, setSignals] = useState<Signal[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(!isFusePage)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [stationFilter, setStationFilter] = useState('')
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set())
  const [detailsBySignal, setDetailsBySignal] = useState<Record<number, SignalDetailsPayload>>({})
  const [detailLoading, setDetailLoading] = useState<Set<number>>(() => new Set())
  const [fuseExits, setFuseExits] = useState<FuseExit[]>([])
  const [weatherFuseEvents, setWeatherFuseEvents] = useState<WeatherFuseEvent[]>([])
  const [fuseSummary, setFuseSummary] = useState<FuseSummary | null>(null)
  const [fuseLoading, setFuseLoading] = useState(isFusePage)
  const [fusePage, setFusePage] = useState(1)
  const [expandedFuses, setExpandedFuses] = useState<Set<number>>(() => new Set())
  const [fuseSellEnabled, setFuseSellEnabled] = useState<boolean | null>(null)
  const [fuseControlLoading, setFuseControlLoading] = useState(false)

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
    if (!isFusePage) void load()
  }, [isFusePage, load])

  const loadFuses = useCallback(async () => {
    setFuseLoading(true)
    setError(null)
    try {
      const [response, controlResponse] = await Promise.all([
        fetch(`/api/model-agreement/fuse-exits?limit=${PAGE_SIZE}&page=${fusePage}`, { cache: 'no-store' }),
        fetch('/api/weather-position-fuse/status', { cache: 'no-store' }),
      ])
      const payload = await response.json() as FusePayload
      if (!response.ok || !payload.success) throw new Error(payload.error || '无法加载天气熔断记录')
      const controlPayload = await controlResponse.json() as FuseControlPayload
      if (!controlResponse.ok || !controlPayload.success || typeof controlPayload.sellEnabled !== 'boolean') {
        throw new Error(controlPayload.error || '无法读取熔断卖出开关')
      }
      setFuseExits(payload.exits ?? [])
      setWeatherFuseEvents(payload.eventFuses ?? [])
      setFuseSummary(payload.summary ?? null)
      setFuseSellEnabled(controlPayload.sellEnabled)
      setExpandedFuses(new Set())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载熔断记录失败')
    } finally {
      setFuseLoading(false)
    }
  }, [fusePage])

  useEffect(() => {
    if (isFusePage) void loadFuses()
  }, [isFusePage, loadFuses])

  const toggleFuseSell = useCallback(async () => {
    if (fuseSellEnabled == null || fuseControlLoading) return
    setFuseControlLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/weather-position-fuse/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sellEnabled: !fuseSellEnabled }),
      })
      const payload = await response.json() as FuseControlPayload
      if (!response.ok || !payload.success || typeof payload.sellEnabled !== 'boolean') {
        throw new Error(payload.error || '熔断卖出开关更新失败')
      }
      setFuseSellEnabled(payload.sellEnabled)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '熔断卖出开关更新失败')
    } finally {
      setFuseControlLoading(false)
    }
  }, [fuseControlLoading, fuseSellEnabled])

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
      <div className="min-w-0 flex-1">
        <h1 className={`${mobile ? 'text-lg' : 'text-xl'} font-semibold text-gray-950`}>{isFusePage ? '模型熔断' : '三源保守下限交易'}</h1>
        <p className="mt-1 max-w-3xl text-xs text-gray-500">{isFusePage ? '集中展示城市当日天气锁，以及有持仓时 SELL NO 的三次 GTD、最终 FAK、成交和剩余仓位。' : '取 WU / TAF / 模型的最低值 T，买入 T-1 档 NO；目标 YES bid 须比市场最高 YES bid 至少低 10¢，NO 价格须严格低于 95¢；NO ask 达到 90¢ 时禁止主动扫单。'}</p>
      </div>
      <div className="flex items-center gap-2">
        {isFusePage ? <button
          type="button"
          onClick={() => void toggleFuseSell()}
          disabled={fuseSellEnabled == null || fuseControlLoading}
          title={fuseSellEnabled === false ? '恢复后，新的熔断 SELL 可以提交到交易所' : '暂停后，熔断判断与留痕继续，但不会提交 SELL'}
          className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium disabled:opacity-60 ${fuseSellEnabled === false ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-rose-300 bg-white text-rose-700 hover:bg-rose-50'}`}
        >
          {fuseSellEnabled === false ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          {fuseControlLoading ? '切换中…' : fuseSellEnabled === false ? '恢复熔断' : '暂停熔断'}
        </button> : null}
        <button type="button" onClick={() => void (isFusePage ? loadFuses() : load())} disabled={isFusePage ? fuseLoading : loading} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60">
          <RefreshCw className={`h-3.5 w-3.5 ${(isFusePage ? fuseLoading : loading) ? 'animate-spin' : ''}`} />刷新
        </button>
      </div>
    </header>

    {isFusePage && fuseSellEnabled === false ? <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">熔断卖出已暂停：风险判断与城市留痕仍会运行，但不会向交易所提交 SELL。</div> : null}

    {error ? <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div> : null}

    {!isFusePage ? <div>
    <section className={`mb-4 overflow-hidden rounded-lg border border-gray-200 bg-white ${mobile ? 'grid grid-cols-2 divide-x divide-y' : 'flex flex-wrap items-stretch divide-x'}`}>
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
          const weatherFused = signal.invalid_reason?.includes('abnormal_weather_event_fused') ?? false
          return <article key={signal.id} className="bg-white">
            <div role="button" tabIndex={0} onClick={() => toggle(signal.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') toggle(signal.id) }} className={`relative grid w-full cursor-pointer text-left hover:bg-gray-50 lg:grid-cols-[150px_1.1fr_1.45fr_1.25fr_36px] lg:items-center ${mobile ? 'gap-2 px-3 py-3 pr-11' : 'gap-3 px-4 py-3'}`}>
              <div><div className="text-xs text-gray-500">{timestamp(signal.created_at)}</div><div className="mt-1 font-mono text-xs font-semibold text-gray-900">#{signal.id} · {signal.station_icao}</div></div>
              <div className="min-w-0"><div className="font-semibold text-gray-950">{signal.city_name}</div><a href={`https://polymarket.com/event/${signal.event_slug}`} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-xs text-teal-700 hover:underline">{signal.bucket_label}<ExternalLink className="h-3 w-3 shrink-0" /></a></div>
              <div className="min-w-0 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-gray-600"><div className="flex items-center justify-between gap-2"><span className="font-medium text-slate-800">{latest ? snapshotEventLabel(latest.event_type) : '当前信号'}</span>{latest ? <span className="shrink-0 text-[10px] text-gray-400">{timestamp(latest.created_at)}</span> : null}</div><div className="mt-1">WU / TAF / 模型：<b className="text-gray-900">{snapshotTemp(signal.wu_rounded_temperature_c)} / {snapshotTemp(signal.taf_temperature_c)} / {snapshotTemp(signal.model_rounded_temperature_c)}</b></div><div className="mt-1"><b className="text-gray-900">{snapshotTemp(signal.target_temperature_c)} NO</b> 执行：<b>{price(latest?.no_bid ?? signal.last_no_bid)} / {price(latest?.no_ask ?? signal.last_no_ask)}</b>{latest?.limit_price != null ? <> · 挂 <b>{price(latest.limit_price)}</b></> : null}</div></div>
              <div className="min-w-0 text-xs"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className={`rounded px-1.5 py-0.5 font-medium ${weatherFused ? 'bg-rose-100 text-rose-800' : signalStyles[signal.status]}`}>{weatherFused ? '天气熔断' : signalLabels[signal.status]}</span><span className={`flex items-center gap-1 ${notificationTone}`}><Bell className="h-3.5 w-3.5" />{notificationLabels[signal.monitor_notification_status]}</span></div><div className="mt-1.5 line-clamp-2 leading-5 text-gray-600" title={rawReason || undefined}>{latestReason}</div></div>
              <button type="button" aria-label={isExpanded ? '收起订单动作' : '展开订单动作'} onClick={(event) => { event.stopPropagation(); toggle(signal.id) }} className={`inline-flex h-8 w-8 items-center justify-center rounded text-gray-400 hover:bg-gray-100 ${mobile ? 'absolute right-2 top-2' : ''}`}><ChevronDown className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} /></button>
            </div>
            {isExpanded ? detailsBySignal[signal.id]
              ? <SignalDetails mobile={mobile} signal={signal} details={detailsBySignal[signal.id]} onShowFuses={() => router.push(mobile ? '/m/model-fuse' : '/model-fuse')} />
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
    </div> : null}

    {isFusePage ? <FuseRecords
      mobile={mobile}
      exits={fuseExits}
      eventFuses={weatherFuseEvents}
      summary={fuseSummary}
      loading={fuseLoading}
      page={fusePage}
      expanded={expandedFuses}
      onToggle={(id) => setExpandedFuses((current) => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })}
      onPageChange={setFusePage}
    /> : null}
  </div>

  return mobile ? content : <PCLayout>{content}</PCLayout>
}

function FuseRecords({ mobile, exits, eventFuses, summary, loading, page, expanded, onToggle, onPageChange }: {
  mobile: boolean; exits: FuseExit[]; eventFuses: WeatherFuseEvent[]; summary: FuseSummary | null; loading: boolean; page: number; expanded: Set<number>
  onToggle: (id: number) => void; onPageChange: (page: number) => void
}) {
  const formattedTriggerSnapshot = (exit: FuseExit) => {
    const raw = exit.trigger_snapshot_json || exit.metar_raw
    try {
      return JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
      return raw
    }
  }
  const [eventFusesExpanded, setEventFusesExpanded] = useState(false)
  const totalPages = Math.max(1, Math.ceil((summary?.total ?? 0) / PAGE_SIZE))
  return <>
    <section className={`mb-4 overflow-hidden rounded-lg border border-gray-200 bg-white ${mobile ? 'grid grid-cols-2 divide-x divide-y' : 'flex flex-wrap items-stretch divide-x'}`}>
      <CompactMetric label="当日锁定" value={summary?.locked ?? 0} tone="rose" />
      <CompactMetric label="退出中" value={summary?.exiting ?? 0} tone="blue" />
      <CompactMetric label="已全部退出" value={summary?.completed ?? 0} tone="green" />
      <CompactMetric label="需要处理" value={summary?.attention ?? 0} tone="rose" />
    </section>
    <section className="mb-4 overflow-hidden rounded-lg border border-rose-200 bg-white">
      <button type="button" onClick={() => setEventFusesExpanded((current) => !current)} aria-expanded={eventFusesExpanded} className="flex w-full items-center justify-between gap-3 bg-rose-50/60 px-4 py-3 text-left hover:bg-rose-50">
        <div><div className="flex items-center gap-2"><h2 className="text-sm font-semibold text-rose-950">城市当日天气锁</h2><span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">{eventFuses.length}</span></div><p className="mt-1 text-xs text-rose-700">仅展示最近 24 小时内进入锁定的城市；默认折叠，展开查看详情。</p></div>
        <ChevronDown className={`h-4 w-4 shrink-0 text-rose-500 transition-transform ${eventFusesExpanded ? 'rotate-180' : ''}`} />
      </button>
      {eventFusesExpanded ? <div className={`grid gap-3 border-t border-rose-100 p-3 ${mobile ? 'grid-cols-1' : 'md:grid-cols-2'}`}>
        {eventFuses.map((event) => <article key={event.event_id} className="rounded-md border border-rose-100 bg-rose-50/30 px-3 py-3 text-xs">
          <div className="flex items-start justify-between gap-3"><div><b className="text-sm text-gray-950">{event.city_name} · {event.station_icao}</b><div className="mt-1 text-gray-500">{event.local_date || '--'} · {timestamp(event.metar_observed_at)}</div></div><span className="shrink-0 rounded bg-rose-100 px-2 py-1 font-semibold text-rose-800">{event.trigger_type === 'speci_impact' ? 'SPECI冲击' : event.weather_source || '天气'}</span></div>
          <div className="mt-2 text-rose-800">风险：<b>{event.trigger_type === 'speci_impact' ? event.trigger_reason || formatWeatherCodes(event.abnormal_codes) : formatWeatherCodes(event.abnormal_codes)}</b> · 当日禁止 BUY</div>
          <div className="mt-2 flex items-center justify-between gap-2"><a href={`https://polymarket.com/event/${event.event_slug}`} target="_blank" rel="noreferrer" className="min-w-0 truncate text-teal-700 hover:underline">{event.event_slug}</a><details className="shrink-0"><summary className="cursor-pointer text-gray-500">原始报文</summary><pre className="mt-2 max-h-44 max-w-xl overflow-auto whitespace-pre-wrap rounded bg-white p-2 text-[10px] text-gray-600">{event.metar_raw}</pre></details></div>
        </article>)}
        {!eventFuses.length ? <div className="px-2 py-5 text-center text-xs text-gray-500">暂无城市当日天气锁</div> : null}
      </div> : null}
    </section>
    <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="border-b border-gray-200 px-4 py-3"><h2 className="text-sm font-semibold text-gray-900">持仓熔断退出记录</h2><p className="mt-1 text-xs text-gray-500">异常天气或三源条件失效后的 SELL NO 退出过程；展开查看触发快照、GTD 与最终 FAK。</p></div>
      <div className="divide-y divide-gray-100">
        {exits.map((exit) => {
          const sold = Math.max(0, exit.initial_size - exit.remaining_size)
          const isExpanded = expanded.has(exit.id)
          const isConditionFuse = exit.trigger_type === 'signal_condition_invalidated'
          const isSpeciImpact = exit.trigger_type === 'speci_impact'
          const fuseTypeLabel = isConditionFuse ? '条件熔断' : isSpeciImpact ? 'SPECI冲击' : '天气熔断'
          return <article key={exit.id}>
            <div role="button" tabIndex={0} onClick={() => onToggle(exit.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onToggle(exit.id) }} className={`relative grid cursor-pointer hover:bg-gray-50 lg:grid-cols-[170px_1fr_1.25fr_1.1fr_36px] lg:items-center ${mobile ? 'gap-2 px-3 py-3 pr-11' : 'gap-3 px-4 py-3'}`}>
              <div><div className="text-xs text-gray-500">{timestamp(exit.metar_observed_at)}</div><div className="mt-1 font-mono text-xs font-semibold text-gray-900">{fuseTypeLabel} #{exit.id}</div></div>
              <div className="min-w-0"><div className="font-semibold text-gray-950">{exit.city_name} · {exit.station_icao}</div><a href={`https://polymarket.com/event/${exit.event_slug}`} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-xs text-teal-700 hover:underline">{exit.local_date && exit.bucket_label ? `${exit.local_date} · ${exit.bucket_label}` : exit.event_slug}<ExternalLink className="h-3 w-3 shrink-0" /></a><div className="mt-1 flex flex-wrap items-center gap-1.5">{exit.signal_id ? <span className="font-mono text-[10px] text-gray-400">模型信号 #{exit.signal_id}</span> : null}{exit.reverse_yes ? <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">反向 YES</span> : null}</div></div>
              <div className="text-xs text-gray-600"><div>{isConditionFuse ? '失效原因' : isSpeciImpact ? '冲击原因' : `${exit.weather_source || '天气'} 风险`}：<b className="text-rose-700">{isConditionFuse || isSpeciImpact ? exit.trigger_reason || '--' : formatWeatherCodes(exit.abnormal_codes)}</b></div><div className="mt-1"><b>SELL NO</b> · 初始 {exit.initial_size.toFixed(2)} · 已卖 {sold.toFixed(2)} · 剩余 {exit.remaining_size.toFixed(2)}</div></div>
              <div className="text-xs"><span className={`rounded px-2 py-1 font-medium ${fuseExitStatusStyle(exit)}`}>{fuseExitStatusLabel(exit)}</span><div className="mt-1.5 line-clamp-2 text-gray-500">{fuseExitReason(exit)}</div></div>
              <button type="button" aria-label={isExpanded ? '收起熔断订单' : '展开熔断订单'} onClick={(event) => { event.stopPropagation(); onToggle(exit.id) }} className={`inline-flex h-8 w-8 items-center justify-center rounded text-gray-400 hover:bg-gray-100 ${mobile ? 'absolute right-2 top-2' : ''}`}><ChevronDown className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} /></button>
            </div>
            {isExpanded ? <div className="border-t border-gray-100 bg-slate-50/70 px-4 py-3">
              <div className={`mb-3 break-words rounded-md border px-3 py-2 text-xs ${isConditionFuse ? 'border-slate-200 bg-white text-slate-800' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
                {isConditionFuse ? <ConditionFuseSnapshot exit={exit} rawSnapshot={formattedTriggerSnapshot(exit)} /> : isSpeciImpact ? <><b>SPECI冲击：</b><span className="ml-1">{exit.trigger_reason || formatWeatherCodes(exit.abnormal_codes)}</span><div className="mt-1 text-[11px] text-rose-700">{exit.metar_raw}</div></> : <><b>触发 {exit.weather_source || '天气报文'}：</b><span className="ml-1">{formatWeatherCodes(exit.abnormal_codes)}</span><div className="mt-1 text-[11px] text-rose-700">{exit.metar_raw}</div></>}
                <div className={`mt-1 text-[10px] ${isConditionFuse ? 'text-slate-400' : 'text-rose-700'}`}>Asset：<span className="font-mono" title={exit.asset_id}>{truncate(exit.asset_id, 12)}</span></div>
              </div>
              {exit.reverse_yes ? <ReverseYesPanel reverse={exit.reverse_yes} /> : null}
              {mobile ? <MobileFuseOrders orders={exit.orders} /> : <FuseOrdersTable orders={exit.orders} />}
            </div> : null}
          </article>
        })}
        {!exits.length ? <div className="px-4 py-14 text-center text-sm text-gray-400">{loading ? '正在加载…' : '暂无天气熔断退出记录'}</div> : null}
      </div>
      <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-600"><span>第 {page}/{totalPages} 页 · 共 {summary?.total ?? 0} 条</span><div className="flex gap-2"><button type="button" onClick={() => onPageChange(Math.max(1, page - 1))} disabled={loading || page <= 1} className="h-8 rounded-md border border-gray-200 bg-white px-3 font-medium disabled:opacity-50">上一页</button><button type="button" onClick={() => onPageChange(Math.min(totalPages, page + 1))} disabled={loading || page >= totalPages} className="h-8 rounded-md border border-gray-200 bg-white px-3 font-medium disabled:opacity-50">下一页</button></div></div>
    </section>
  </>
}

function ReverseYesPanel({ reverse }: { reverse: ReverseYesSignal }) {
  return <section className="mb-3 overflow-hidden rounded-md border border-violet-200 bg-white text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-100 bg-violet-50/60 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2"><b className="text-violet-950">模型主路反向 YES</b><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${reverseYesStatusStyles[reverse.status]}`}>{reverseYesStatusLabels[reverse.status]}</span><span className="text-[11px] text-violet-700">{reverse.reason || '模型下移触发'}</span></div>
      <span className="font-mono text-[10px] text-violet-400">#{reverse.id}</span>
    </div>
    <div className="grid grid-cols-2 gap-px bg-violet-100 sm:grid-cols-4">
      <div className="bg-white px-3 py-2"><div className="text-[10px] text-gray-400">模型主路原数</div><b className="mt-0.5 block text-gray-950">{snapshotTemp(reverse.entry_model_prediction_c)} → {snapshotTemp(reverse.trigger_model_prediction_c)}</b></div>
      <div className="bg-white px-3 py-2"><div className="text-[10px] text-gray-400">BUY 条件</div><b className="mt-0.5 block text-gray-950">ASK &lt; {price(reverse.entry_ask_cap)} · {reverse.base_shares} shares</b></div>
      <div className="bg-white px-3 py-2"><div className="text-[10px] text-gray-400">BUY 实际成交</div><b className="mt-0.5 block text-gray-950">{reverse.filled_shares.toFixed(2)} @ {price(reverse.entry_average_price)}</b></div>
      <div className="bg-white px-3 py-2"><div className="text-[10px] text-gray-400">SELL 目标</div><b className="mt-0.5 block text-gray-950">成交均价 ×{reverse.exit_multiplier} · {price(reverse.exit_target_price)}</b></div>
    </div>
    {reverse.error ? <div className="border-t border-rose-100 bg-rose-50 px-3 py-2 text-rose-700">{reverse.error}</div> : null}
    <div className="divide-y divide-gray-100">
      {reverse.orders.map((order) => <div key={order.id} className="grid gap-1 px-3 py-2 text-[11px] text-gray-600 sm:grid-cols-[150px_120px_1fr_1fr] sm:items-center">
        <div><b className={order.leg === 'entry_buy' ? 'text-violet-800' : 'text-teal-800'}>{order.side} YES · {order.stage} #{order.attempt}</b><div className="text-[10px] text-gray-400">{timestamp(order.created_at)}</div></div>
        <span className={`w-fit rounded px-1.5 py-0.5 text-[10px] font-medium ${order.status === 'filled' ? 'bg-emerald-100 text-emerald-700' : order.status === 'live' ? 'bg-indigo-100 text-indigo-700' : order.status === 'failed' ? 'bg-rose-100 text-rose-700' : 'bg-gray-100 text-gray-600'}`}>{orderLabels[order.status]}</span>
        <div>请求 <b>{order.requested_shares.toFixed(2)} @ {price(order.limit_price)}</b> · 成交 <b>{order.filled_shares.toFixed(2)} @ {price(order.average_fill_price)}</b></div>
        <div className="min-w-0"><span className="font-mono text-[10px]" title={order.exchange_order_id || ''}>{truncate(order.exchange_order_id)}</span>{order.error ? <span className="ml-2 text-rose-700">{order.error}</span> : null}{order.response_json && order.response_json !== '{}' ? <details className="ml-2 inline"><summary className="inline cursor-pointer text-gray-400">响应</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-2 text-[10px]">{order.response_json}</pre></details> : null}</div>
      </div>)}
      {!reverse.orders.length ? <div className="px-3 py-3 text-center text-[11px] text-gray-400">尚未产生反向 YES 订单</div> : null}
    </div>
  </section>
}

function ConditionFuseSnapshot({ exit, rawSnapshot }: { exit: FuseExit; rawSnapshot: string }) {
  const snapshot = parseConditionTriggerSnapshot(exit)
  if (!snapshot?.current) {
    return <><b>三源、信号与盘口快照</b><div className="mt-2 text-[11px] text-rose-700">该记录缺少可解析的结构化三源数据，请查看原始快照。</div><details className="mt-2"><summary className="cursor-pointer text-[11px] text-slate-500">原始快照</summary><pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-white/70 p-2 text-[10px] text-slate-700">{rawSnapshot}</pre></details></>
  }
  const current = snapshot.current

  const sources = [
    {
      key: 'wu', label: 'WU',
      entry: snapshot.linkedSignal?.wuTemperatureC ?? snapshot.linkedSignal?.wuRoundedTemperatureC,
      current: current.wuTemperatureC ?? current.wuRoundedTemperatureC,
      decisionCurrent: current.wuRoundedTemperatureC,
    },
    {
      key: 'taf', label: 'TAF',
      entry: snapshot.linkedSignal?.tafTemperatureC,
      current: current.tafTemperatureC,
      decisionCurrent: current.tafTemperatureC,
    },
    {
      key: 'model', label: '模型主路',
      entry: snapshot.linkedSignal?.modelPredictionC ?? snapshot.linkedSignal?.modelRoundedTemperatureC,
      current: current.modelPredictionC ?? current.modelRoundedTemperatureC,
      decisionCurrent: current.modelRoundedTemperatureC,
    },
  ]
  const finiteSources = sources.filter((source) => source.decisionCurrent != null && Number.isFinite(source.decisionCurrent))
  const recordedFloor = current.condition?.floorTemperatureC
  const floor = recordedFloor != null && Number.isFinite(recordedFloor)
    ? recordedFloor
    : finiteSources.length ? Math.min(...finiteSources.map((source) => source.decisionCurrent as number)) : null
  const drivers = floor == null ? [] : finiteSources.filter((source) => Math.abs((source.decisionCurrent as number) - floor) < 0.000_001)
  const bucket = snapshot.position?.bucketLabel || snapshot.market?.lineLabel || exit.bucket_label || '--'
  const condition = current.condition
  const marketFloor = condition?.marketFloorTemperature
  const marketUnit = condition?.marketUnit ?? 'C'

  return <div>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <b className="text-slate-950">三源判定</b>
      <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">{drivers.length ? `${drivers.map((source) => source.label).join(' + ')} 决定下限` : '条件熔断'}</span>
      <span title={condition?.reason || snapshot.reason || exit.trigger_reason || undefined} className="min-w-[180px] flex-1 truncate text-[11px] text-rose-700">{condition?.reason || snapshot.reason || exit.trigger_reason || '三源条件不再支持当前 NO 持仓'}</span>
      <details className="shrink-0"><summary className="cursor-pointer text-[10px] text-slate-400">原始快照</summary><pre className="mt-1 max-h-72 max-w-4xl overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-[10px] text-slate-700">{rawSnapshot}</pre></details>
    </div>
    <div className="mt-2 flex flex-wrap gap-1.5">
      {sources.map((source) => {
        const isDriver = drivers.some((driver) => driver.key === source.key)
        const changed = source.entry != null && source.current != null && source.entry !== source.current
        const title = [
          source.decisionCurrent != null ? `策略判定值：${snapshotTemp(source.decisionCurrent)}` : null,
          source.key === 'model' && current.modelPredictionRoute ? `模型线路：${current.modelPredictionRoute}` : null,
        ].filter(Boolean).join('；')
        return <div key={source.key} title={title || undefined} className={`inline-flex h-10 min-w-[126px] items-center gap-1.5 rounded border px-2 ${isDriver ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-slate-50/60'}`}>
          <span className={`text-[11px] font-semibold ${isDriver ? 'text-rose-700' : 'text-slate-500'}`}>{source.label}</span>
          <span className={`text-[9px] ${changed ? 'font-medium text-rose-600' : 'text-slate-400'}`}>{snapshotTemp(source.entry)}→</span>
          <b className="text-sm text-slate-950">{snapshotTemp(source.current)}</b>
        </div>
      })}
      <div className="inline-flex h-10 items-center gap-2 rounded border border-slate-200 bg-slate-50/60 px-2"><span className="text-[10px] text-slate-400">下限 / 持仓</span><b>{marketFloor != null ? snapshotTemp(marketFloor, marketUnit) : snapshotTemp(floor)} / {bucket}</b></div>
      <div className="inline-flex h-10 items-center gap-2 rounded border border-slate-200 bg-slate-50/60 px-2"><span className="text-[10px] text-slate-400">成本→现价</span><b>{price(snapshot.position?.averagePrice)}→{price(snapshot.position?.currentPrice)}</b></div>
      <div className="inline-flex h-10 items-center gap-2 rounded border border-slate-200 bg-slate-50/60 px-2"><span className="text-[10px] text-slate-400">盘口</span><b>YES {price(snapshot.market?.yesQuote?.bestBid)}/{price(snapshot.market?.yesQuote?.bestAsk)} · NO {price(snapshot.market?.noQuote?.bestBid)}/{price(snapshot.market?.noQuote?.bestAsk)}</b></div>
    </div>
  </div>
}

function FuseOrdersTable({ orders }: { orders: FuseOrder[] }) {
  return <div className="overflow-x-auto rounded-md border border-gray-200 bg-white"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-3 py-2 font-medium">时间</th><th className="px-3 py-2 font-medium">卖出阶段</th><th className="px-3 py-2 font-medium">盘口</th><th className="px-3 py-2 font-medium">请求卖出</th><th className="px-3 py-2 font-medium">本次成交</th><th className="px-3 py-2 font-medium">剩余仓位</th><th className="px-3 py-2 font-medium">订单 / 错误</th></tr></thead><tbody className="divide-y divide-gray-100">{orders.map((order) => <tr key={order.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{timestamp(order.created_at)}</td><td className="whitespace-nowrap px-3 py-2.5 font-semibold">SELL NO · {order.stage} #{order.attempt}</td><td className="whitespace-nowrap px-3 py-2.5">{price(order.best_bid)} / {price(order.best_ask)}<div className="mt-1 text-gray-400">挂价 {price(order.limit_price)}</div></td><td className="px-3 py-2.5">{order.requested_size.toFixed(2)} shares</td><td className="px-3 py-2.5 font-semibold text-emerald-700">{order.filled_size.toFixed(2)} shares</td><td className="px-3 py-2.5">{order.remaining_size.toFixed(2)} shares</td><td className="max-w-[280px] px-3 py-2.5"><span className="font-mono text-[10px]">{truncate(order.order_id)}</span>{order.error ? <div className="mt-1 break-words text-rose-700">{order.error}</div> : null}<details className="mt-1"><summary className="cursor-pointer text-[10px] text-gray-400">交易所响应</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-2 text-[10px]">{order.response_json}</pre></details></td></tr>)}{!orders.length ? <tr><td colSpan={7} className="px-3 py-8 text-center text-gray-400">暂无卖出订单动作</td></tr> : null}</tbody></table></div>
}

function MobileFuseOrders({ orders }: { orders: FuseOrder[] }) {
  if (!orders.length) return <div className="rounded-md border border-dashed border-gray-300 bg-white px-3 py-6 text-center text-xs text-gray-400">暂无卖出订单动作</div>
  return <div className="space-y-2">{orders.map((order) => <div key={order.id} className="rounded-md border border-gray-200 bg-white px-3 py-3 text-xs text-gray-700">
    <div className="flex items-start justify-between gap-2"><div><b className="text-gray-950">SELL NO · {order.stage} #{order.attempt}</b><div className="mt-1 text-[10px] text-gray-400">{timestamp(order.created_at)}</div></div><span className={`shrink-0 rounded px-2 py-0.5 font-medium ${order.error ? 'bg-rose-100 text-rose-700' : order.filled_size > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>{order.error ? '异常' : order.filled_size > 0 ? '有成交' : '零成交'}</span></div>
    <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2"><div><span className="text-gray-400">盘口</span><div className="mt-0.5 font-medium">{price(order.best_bid)} / {price(order.best_ask)}</div></div><div><span className="text-gray-400">挂价</span><div className="mt-0.5 font-medium">{price(order.limit_price)}</div></div><div><span className="text-gray-400">请求卖出</span><div className="mt-0.5 font-medium">{order.requested_size.toFixed(2)}</div></div><div><span className="text-gray-400">本次成交</span><div className="mt-0.5 font-semibold text-emerald-700">{order.filled_size.toFixed(2)}</div></div><div><span className="text-gray-400">剩余仓位</span><div className="mt-0.5 font-medium">{order.remaining_size.toFixed(2)}</div></div><div><span className="text-gray-400">订单号</span><div className="mt-0.5 font-mono text-[10px]">{truncate(order.order_id)}</div></div></div>
    {order.error ? <div className="mt-2 break-words rounded bg-rose-50 px-2 py-1.5 text-rose-700">{order.error}</div> : null}<details className="mt-2"><summary className="cursor-pointer text-[10px] text-gray-400">交易所响应</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-2 text-[10px]">{order.response_json}</pre></details>
  </div>)}</div>
}

function weatherReviewSummary(review: SignalDetailsPayload['weather_reviews'][number]) {
  if (review.revoked_at_ms && !review.task_id) {
    return `${review.status} · 已撤销，未提交 · ${review.revoke_reason ?? review.reason ?? '交易信号已失效'}`
  }
  if (review.revoked_at_ms && ['QUEUED', 'SUBMITTING', 'RUNNING'].includes(review.status)) {
    return `${review.status} · 已失效，远端收尾中（不可交易） · ${review.revoke_reason ?? review.reason ?? '等待远端终态'}`
  }
  if (review.status === 'WAIT') return `WAIT · 本轮已结束，不发布方向 · ${review.reason ?? '证据或可预测性不足'}`
  return `${review.status}${review.revoked_at_ms ? ' · 已失效' : ''} · ${review.reason ?? '排队/分析中'}`
}

function SignalDetails({ mobile, signal, details, onShowFuses }: { mobile: boolean; signal: Signal; details: SignalDetailsPayload; onShowFuses: () => void }) {
  return <div className="border-t border-gray-100 bg-slate-50/70 px-4 py-4">
    <div className={`grid gap-2 text-xs ${mobile ? 'grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'}`}>
      <Info label="目标市场" value={`${signal.local_date} · ${signal.bucket_label}`} />
      <Info label="执行方向 / Asset" value={`${signal.execution_side} · ${truncate(signal.execution_asset_id, 12)}`} title={signal.execution_asset_id} mono />
      <Info label="Bark" value={`${notificationLabels[signal.monitor_notification_status]} · ${timestamp(signal.monitor_notified_at)}`} hint={signal.monitor_notification_reason} />
      <Info
        label="信号结果"
        value={signal.invalid_reason?.includes('abnormal_weather_event_fused') ? '天气熔断' : signalLabels[signal.status]}
        hint={signal.invalid_reason ? readableReason(signal.invalid_reason) : `到期 ${timestamp(signal.expires_at)}`}
      />
    </div>
    {details.fuse_exits.length ? <LinkedFuseSummary mobile={mobile} exits={details.fuse_exits} onShowFuses={onShowFuses} /> : null}
    <section className="mt-4 space-y-2 text-xs">
      <h3 className="font-semibold">Weather Agent 入场审核</h3>
      {!details.weather_reviews?.length ? <p className="text-gray-500">暂无审核记录；未获有效审核不得新建 BUY。</p> : null}
      {details.weather_reviews?.map(review => <details key={review.id} className="rounded border bg-white p-3">
        <summary className="cursor-pointer">审核 #{review.id} · 第 {review.round} 轮 · {weatherReviewSummary(review)}</summary>
        <div className="mt-2 break-all text-gray-600">request_id: {review.request_id}<br />task_id: {review.task_id ?? '等待提交'}<br />
          创建：{timestamp(new Date(review.created_at_ms).toISOString())} · 有效至：{review.expires_at_ms ? timestamp(new Date(review.expires_at_ms).toISOString()) : '--'}<br />
          失效原因：{review.revoke_reason ?? '--'}<br />
          关联本地订单：{details.orders.filter(order => order.weather_review_id === review.id).map(order => `#${order.id} / ${order.exchange_order_id ?? '未确认'}`).join('，') || '无'}
        </div>
        <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2 text-[10px]">{JSON.stringify({ input: JSON.parse(review.input_json), task: JSON.parse(review.task_json ?? 'null'), audit: JSON.parse(review.audit_json ?? 'null'), events: review.events }, null, 2)}</pre>
      </details>)}
    </section>
    <FactorSnapshots mobile={mobile} signal={signal} snapshots={details.factor_snapshots} />
    {details.wu_blocks.length ? mobile ? <MobileWuBlocks blocks={details.wu_blocks} /> : <WuBlocksTable blocks={details.wu_blocks} /> : null}
    {mobile ? <MobileBuyOrders signal={signal} orders={details.orders} /> : <BuyOrdersTable signal={signal} orders={details.orders} />}
  </div>
}

function WuBlocksTable({ blocks }: { blocks: WuBlock[] }) {
  return <div className="mt-4 overflow-x-auto rounded-md border border-amber-200 bg-amber-50/50"><table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-amber-50 text-amber-900"><tr><th className="px-3 py-2 font-medium">WU 拦截时间</th><th className="px-3 py-2 font-medium">目标（取整）</th><th className="px-3 py-2 font-medium">WU 预测（取整）</th><th className="px-3 py-2 font-medium">WU 快照</th><th className="px-3 py-2 font-medium">原因</th></tr></thead><tbody className="divide-y divide-amber-100">{blocks.map((block) => <tr key={block.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{timestamp(block.created_at)}</td><td className="px-3 py-2.5">{block.target_temperature.toFixed(1)}°{block.market_unit} → <b>{block.target_rounded_temperature}°{block.market_unit}</b></td><td className="px-3 py-2.5">{block.wu_forecast_temperature.toFixed(1)}°{block.market_unit} → <b>{block.wu_rounded_temperature}°{block.market_unit}</b><div className="mt-1 text-gray-400">原始 {block.wu_forecast_high_f.toFixed(1)}°F</div></td><td className="px-3 py-2.5">#{block.weather_com_snapshot_id}<div className="mt-1 text-gray-400">{timestamp(block.forecast_collected_at_utc)}</div></td><td className="max-w-[340px] break-words px-3 py-2.5 text-amber-900">{block.reason}</td></tr>)}</tbody></table></div>
}

function MobileWuBlocks({ blocks }: { blocks: WuBlock[] }) {
  return <section className="mt-4 space-y-2">{blocks.map((block) => <div key={block.id} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-3 text-xs text-amber-950"><div className="flex items-start justify-between gap-2"><b>WU 天气拦截</b><span className="text-[10px] text-amber-700">{timestamp(block.created_at)}</span></div><div className="mt-2 grid grid-cols-2 gap-2"><div><span className="text-amber-700">目标档</span><div className="mt-0.5 font-medium">{block.target_temperature.toFixed(1)}°{block.market_unit} → {block.target_rounded_temperature}°{block.market_unit}</div></div><div><span className="text-amber-700">WU预测</span><div className="mt-0.5 font-medium">{block.wu_forecast_temperature.toFixed(1)}°{block.market_unit} → {block.wu_rounded_temperature}°{block.market_unit}</div></div></div><div className="mt-2 break-words">{block.reason}</div><div className="mt-1 text-[10px] text-amber-700">WU快照 #{block.weather_com_snapshot_id} · {timestamp(block.forecast_collected_at_utc)}</div></div>)}</section>
}

function BuyOrdersTable({ signal, orders }: { signal: Signal; orders: Order[] }) {
  return <div className="mt-4 overflow-x-auto rounded-md border border-gray-200 bg-white"><table className="w-full min-w-[980px] text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-3 py-2 font-medium">动作时间</th><th className="px-3 py-2 font-medium">序号 / 类型</th><th className="px-3 py-2 font-medium">动作结果</th><th className="px-3 py-2 font-medium">下单盘口</th><th className="px-3 py-2 font-medium">请求</th><th className="px-3 py-2 font-medium">成交</th><th className="px-3 py-2 font-medium">交易所订单</th><th className="px-3 py-2 font-medium">错误 / 撤单</th></tr></thead><tbody className="divide-y divide-gray-100">{orders.map((order) => <tr key={order.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{timestamp(order.created_at)}</td><td className="whitespace-nowrap px-3 py-2.5 font-medium">#{order.sequence} · {orderTypeLabels[order.order_type]} · BUY {order.execution_side}</td><td className="px-3 py-2.5"><span className={`rounded px-2 py-1 font-medium ${orderStyles[order.status]}`}>{orderLabels[order.status]}</span></td><td className="whitespace-nowrap px-3 py-2.5"><b>{order.execution_side}</b> {price(order.execution_bid)} / {price(order.execution_ask)}<div className="mt-1 text-gray-400">YES 旁路 {price(order.yes_bid)} / {price(order.yes_ask)}</div></td><td className="whitespace-nowrap px-3 py-2.5">{order.order_type === 'FAK' ? `$${order.requested_notional_usd?.toFixed(2) ?? '--'}` : `${order.requested_shares?.toFixed(2) ?? '--'} shares @ ${price(order.limit_price)}`}<div className="mt-1 text-gray-400">约 ${order.requested_notional_usd?.toFixed(2) ?? '--'}</div></td><td className="whitespace-nowrap px-3 py-2.5">{order.filled_shares.toFixed(2)} shares<div className="mt-1 text-gray-400">均价 {price(order.average_fill_price)}</div></td><td className="px-3 py-2.5 font-mono text-[11px]" title={order.exchange_order_id || ''}>{truncate(order.exchange_order_id)}</td><td className="max-w-[260px] px-3 py-2.5"><div className="break-words text-rose-700" title={order.error || undefined}>{order.error ? readableReason(order.error) : '--'}</div>{order.cancel_requested_at ? <div className="mt-1 text-gray-500">撤单 {timestamp(order.cancel_requested_at)}</div> : null}{order.response_json && order.response_json !== '{}' ? <details className="mt-1"><summary className="cursor-pointer text-gray-500">交易所响应</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-2 text-[10px]">{order.response_json}</pre></details> : null}</td></tr>)}{!orders.length ? <tr><td colSpan={8} className="px-3 py-8 text-center text-gray-400">尚未执行下单动作；当前原因：{readableReason(signal.monitor_notification_reason || signal.invalid_reason || '等待交易条件')}</td></tr> : null}</tbody></table></div>
}

function MobileBuyOrders({ signal, orders }: { signal: Signal; orders: Order[] }) {
  if (!orders.length) return <div className="mt-4 rounded-md border border-dashed border-gray-300 bg-white px-3 py-5 text-center text-xs text-gray-500">尚未执行下单动作<div className="mt-1 text-gray-400">{readableReason(signal.monitor_notification_reason || signal.invalid_reason || '等待交易条件')}</div></div>
  return <section className="mt-4 space-y-2">{orders.map((order) => <div key={order.id} className="rounded-md border border-gray-200 bg-white px-3 py-3 text-xs text-gray-700"><div className="flex items-start justify-between gap-2"><div><b className="text-gray-950">BUY {order.execution_side} · {orderTypeLabels[order.order_type]} #{order.sequence}</b><div className="mt-1 text-[10px] text-gray-400">{timestamp(order.created_at)}</div></div><span className={`shrink-0 rounded px-2 py-0.5 font-medium ${orderStyles[order.status]}`}>{orderLabels[order.status]}</span></div><div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2"><div><span className="text-gray-400">盘口</span><div className="mt-0.5 font-medium">{price(order.execution_bid)} / {price(order.execution_ask)}</div></div><div><span className="text-gray-400">挂价</span><div className="mt-0.5 font-medium">{price(order.limit_price)}</div></div><div><span className="text-gray-400">请求</span><div className="mt-0.5 font-medium">{order.requested_shares?.toFixed(2) ?? '--'} shares</div></div><div><span className="text-gray-400">成交</span><div className="mt-0.5 font-semibold text-emerald-700">{order.filled_shares.toFixed(2)} shares</div></div><div><span className="text-gray-400">成交均价</span><div className="mt-0.5 font-medium">{price(order.average_fill_price)}</div></div><div><span className="text-gray-400">订单号</span><div className="mt-0.5 font-mono text-[10px]">{truncate(order.exchange_order_id)}</div></div></div>{order.error ? <div className="mt-2 break-words rounded bg-rose-50 px-2 py-1.5 text-rose-700">{readableReason(order.error)}</div> : null}{order.cancel_requested_at ? <div className="mt-2 text-[10px] text-gray-500">撤单 {timestamp(order.cancel_requested_at)}</div> : null}{order.response_json && order.response_json !== '{}' ? <details className="mt-2"><summary className="cursor-pointer text-[10px] text-gray-400">交易所响应</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-gray-100 p-2 text-[10px]">{order.response_json}</pre></details> : null}</div>)}</section>
}

function LinkedFuseSummary({ mobile, exits, onShowFuses }: { mobile: boolean; exits: FuseExit[]; onShowFuses: () => void }) {
  const latest = exits[0]
  const sold = Math.max(0, latest.initial_size - latest.remaining_size)
  const isConditionFuse = latest.trigger_type === 'signal_condition_invalidated'
  const isSpeciImpact = latest.trigger_type === 'speci_impact'
  return <section className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-3 text-xs text-rose-950">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><ShieldAlert className="h-4 w-4 text-rose-700" /><b>{isConditionFuse ? '三源条件熔断退出' : isSpeciImpact ? 'SPECI冲击退出' : `${latest.weather_source || '天气'} 熔断退出`}</b><span className={`rounded px-2 py-0.5 font-medium ${fuseExitStatusStyle(latest)}`}>{fuseExitStatusLabel(latest)}</span></div><div className="mt-2">{isConditionFuse ? <>失效原因：<b>{latest.trigger_reason || '--'}</b></> : isSpeciImpact ? <>冲击原因：<b>{latest.trigger_reason || '--'}</b></> : <>异常天气：<b>{formatWeatherCodes(latest.abnormal_codes)}</b></>} · SELL NO：初始 <b>{latest.initial_size.toFixed(2)}</b> · 已卖 <b>{sold.toFixed(2)}</b> · 剩余 <b>{latest.remaining_size.toFixed(2)}</b> shares</div><div className="mt-1 text-rose-700">触发时间 {timestamp(latest.metar_observed_at)} · GTD {latest.passive_attempts} 次 · FAK {latest.fak_attempts} 次</div></div>
      <button type="button" onClick={onShowFuses} className={`h-8 rounded-md border border-rose-300 bg-white px-3 font-medium text-rose-800 hover:bg-rose-100 ${mobile ? 'w-full' : 'shrink-0'}`}>查看完整熔断记录</button>
    </div>
  </section>
}

function FactorSnapshots({ mobile, signal, snapshots }: { mobile: boolean; signal: Signal; snapshots: FactorSnapshot[] }) {
  const [showAll, setShowAll] = useState(false)
  if (!snapshots.length) return <div className="mt-4 rounded-md border border-dashed border-gray-300 bg-white px-3 py-3 text-xs text-gray-500">该信号创建于全要素审计上线前，暂无历史快照；后续新信号与动作会自动记录。</div>

  const defaultCount = mobile ? 5 : 12
  const visibleSnapshots = showAll ? snapshots : snapshots.slice(0, defaultCount)

  return <section className="mt-4 rounded-md border border-slate-200 bg-white">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
      <div><h3 className="text-xs font-semibold text-slate-900">执行轨迹</h3><p className="mt-0.5 text-[11px] text-slate-500">最近 {Math.min(defaultCount, snapshots.length)} 条 / 共 {snapshots.length} 条，完整数据可单独展开。</p></div>
      {snapshots.length > defaultCount ? <button type="button" onClick={() => setShowAll((current) => !current)} className="h-7 rounded border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50">{showAll ? '收起' : `查看全部 ${snapshots.length} 条`}</button> : null}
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
