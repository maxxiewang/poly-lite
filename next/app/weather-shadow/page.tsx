'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, CheckCircle2, Clock, Database, ExternalLink, RefreshCw, Tag, XCircle } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'

type ShadowStatusResponse = {
  success: boolean
  status?: {
    enabled: boolean
    startedAt: string | null
    lastHeartbeatAt: string | null
    lastError: string | null
    details?: {
      regions: string[]
      wsStatus: string
      lastDiscoveryAt: string | null
      discoveredCityCount: number
      localActiveHoursEnabled: boolean
      skippedInactiveLocalTimeCityCount: number
      skippedInactiveLocalTimeCities: string[]
      discoveredGroupCount: number
      subscribedAssetCount: number
      lastWsOpenAt: string | null
      lastWsMessageAt: string | null
      wsMessageCount: number
      evaluatedPairCount: number
      trailingEvaluateCount: number
      armedPairCount: number
      missingLookbackCount: number
      belowScoreCount: number
      signalCount: number
      lastSignalAt: string | null
      lastEvalSummaryAt: string | null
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
  signal_key: string
  city_name: string
  event_slug: string
  event_title: string
  old_line_label: string
  new_line_label: string
  old_yes_now: number | null
  old_no_now: number | null
  new_yes_now: number | null
  new_no_now: number | null
  old_yes_lookback: number | null
  old_no_lookback: number | null
  new_yes_lookback: number | null
  new_no_lookback: number | null
  old_yes_fall: number | null
  old_no_rise: number | null
  new_yes_rise: number | null
  cross_age_seconds: number | null
  old_yes_history_median_30m: number | null
  old_yes_history_sample_count_30m: number
  old_yes_history_required_count_30m: number
  was_prepriced: number
  was_flat_high: number
  simulated_entry_price: number | null
  max_notional_usd: number
  score: number
  reasons_json: string
  snapshot_json: string
  status: string
  manual_label: ShadowManualLabel | null
  manual_note: string | null
  triggered_at: string
  created_at: string
  updated_at: string
}

type ShadowFollowup = {
  id: number
  signal_id: number
  seconds_after: number
  checked_at: string
  old_yes_price: number | null
  old_no_price: number | null
  new_yes_price: number | null
  new_no_price: number | null
  exit_bid_price: number | null
  paper_pnl: number | null
}

type ShadowOrder = {
  id: number
  signal_id: number
  signal_key: string
  signal_type: string
  city_name: string
  event_slug: string
  old_line_label: string
  new_line_label: string
  token_id: string
  side: string
  outcome: string
  order_type: string
  status: 'skipped' | 'pending' | 'submitted' | 'failed'
  notional_usd: number
  max_spend_usd: number
  price_cap: number | null
  observed_ask: number | null
  reason: string | null
  response_json: string
  error: string | null
  attempted_at: string
  created_at: string
  updated_at: string
}

type SignalsResponse = {
  success: boolean
  signals?: ShadowSignal[]
  error?: string
  detail?: string
}

type ShadowRejected = {
  id: number
  rejected_key: string
  city_name: string
  event_slug: string
  old_line_label: string
  new_line_label: string
  score: number
  passed: number
  total: number
  reasons_json: string
  missing_json: string
  snapshot_json: string
  rejected_at: string
  created_at: string
  updated_at: string
}

type RejectedResponse = {
  success: boolean
  rejected?: ShadowRejected[]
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

type ShadowManualLabel = 'true_switch' | 'fake_switch' | 'too_late' | 'flat_already' | 'bad_liquidity' | 'unclear'

const labelOptions: Array<{ label: ShadowManualLabel; text: string }> = [
  { label: 'true_switch', text: '真切换' },
  { label: 'fake_switch', text: '假切换' },
  { label: 'too_late', text: '太晚' },
  { label: 'flat_already', text: '已横盘' },
  { label: 'bad_liquidity', text: '流动性差' },
  { label: 'unclear', text: '不确定' },
]

const signalRuleThresholds = {
  oldNoBid: 0.55,
  newYesBid: 0.5,
  newYesConfirmRise: 0.05,
  newYesStrongRise: 0.3,
  oldNoStrongRise: 0.3,
  maxEntry: 0.85,
  earlyOldNoBid: 0.45,
  earlyNewYesBid: 0.4,
  earlyRise: 0.3,
  earlyMaxEntry: 0.8,
  oldYesHistoryMedian30m: 0.55,
  oldYesHistorySampleCount30m: 20,
}

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}c`
}

function formatSigned(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  const sign = value > 0 ? '+' : ''
  return `${sign}${Math.round(value * 100)}c`
}

function formatDeltaToThreshold(value: number | null | undefined, threshold: number, strict = false) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '缺样本'
  const diff = value - threshold
  const ok = strict ? value > threshold : value >= threshold
  if (ok) return `超出 ${formatSigned(diff)}`
  return `差 ${formatSigned(Math.abs(diff))}`
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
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
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s 前`
}

function formatUsd(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `$${value.toFixed(value >= 10 ? 0 : 2)}`
}

function describeOrderStatus(status: ShadowOrder['status']) {
  if (status === 'submitted') return '已提交'
  if (status === 'pending') return '提交中'
  if (status === 'failed') return '失败'
  return '跳过'
}

function orderStatusClass(status: ShadowOrder['status']) {
  if (status === 'submitted') return 'bg-emerald-100 text-emerald-700'
  if (status === 'pending') return 'bg-blue-100 text-blue-700'
  if (status === 'failed') return 'bg-rose-100 text-rose-700'
  return 'bg-gray-100 text-gray-700'
}

function describeOrderReason(reason: string | null | undefined) {
  if (!reason) return '--'
  const map: Record<string, string> = {
    execution_disabled: '实盘开关关闭',
    early_execution_disabled: '早期信号下单关闭',
    formal_execution_disabled: '正式信号下单关闭',
    invalid_notional: '下单金额无效',
    invalid_max_spend: '总支出上限小于买入金额',
    missing_old_no_ask: '缺少旧 NO ask，无法 taker 买入',
    price_above_cap: '买旧 NO ask 超过价格上限',
    daily_max_notional_reached: '达到当天实盘金额上限',
    placing_market_order: '正在提交 Polymarket market order',
    place_market_order_ok: 'Polymarket 已接受下单请求',
    place_market_order_failed: 'Polymarket 下单失败',
  }
  return map[reason] ?? reason
}

function polymarketEventHref(eventSlug: string | null | undefined) {
  if (!eventSlug) return null
  return `https://polymarket.com/event/${eventSlug}`
}

function describeCondition(value: string) {
  if (value === 'signal_type=formal') return '正式信号'
  if (value === 'signal_type=early') return '早期异动'
  if (value === 'switch_direction=up') return '上跳切换'
  if (value === 'switch_direction=down') return '下跳切换'
  if (value === 'trigger_mode=armed') return 'armed 触发'
  if (value.startsWith('armed_age=')) return `armed 等待 ${value.split('=')[1]}s`
  if (value.startsWith('early_old_no_current=')) return `早期旧 NO bid ${value.split('=')[1]}`
  if (value.startsWith('early_new_yes_current=')) return `早期新 YES bid ${value.split('=')[1]}`
  if (value.startsWith('early_rise ')) return `早期涨幅 ${value.replace('early_rise ', '')}`
  if (value.startsWith('early_momentum_window=')) return `早期异动窗口 ${value.replace('early_momentum_window=', '')}`
  if (value.startsWith('momentum_window=')) return `正式异动窗口 ${value.replace('momentum_window=', '')}`
  if (value.startsWith('momentum_low ')) return `异动不足 ${value.replace('momentum_low ', '')}`
  if (value.startsWith('early_entry=')) return `早期买旧 NO ask ${value.split('=')[1]}`
  if (value.startsWith('new_yes_current=')) return `新 YES bid ${value.split('=')[1]}`
  if (value.startsWith('new_yes_confirm=')) {
    const [pricePart, risePart] = value.split(' ')
    return `新 YES 确认 ${pricePart.split('=')[1]}，35s 涨幅 ${risePart?.split('=')[1] ?? '--'}`
  }
  if (value.startsWith('old_no_current=')) return `旧 NO bid ${value.split('=')[1]}`
  if (value.startsWith('old_yes_history_30m_median=')) {
    const [medianPart, samplePart] = value.split(' ')
    return `旧 YES 30m 中位 ${medianPart.split('=')[1]}，样本 ${samplePart?.split('=')[1] ?? '--'}`
  }
  if (value.startsWith('old_yes_history_low ')) return `旧 YES 30m 历史不足 ${value.replace('old_yes_history_low ', '')}`
  if (value.startsWith('new_yes_not_prepriced_max=')) return `新 YES 未提前高位 max ${value.split('=')[1]}`
  if (value.startsWith('new_yes_lookback_under_cap=')) return `新 YES 35s 前未高位 ${value.split('=')[1]}`
  if (value.startsWith('old_no_lookback_under_cap=')) return `旧 NO 35s 前未高位 ${value.split('=')[1]}`
  if (value.startsWith('entry_under_cap=')) return `买旧 NO ask ${value.split('=')[1]}`
  if (value.startsWith('new_yes_below_')) return `新 YES bid 未到 ${value.replace('new_yes_below_', '')}`
  if (value.startsWith('new_yes_confirm_below_')) return `新 YES bid 未到 ${value.replace('new_yes_confirm_below_', '')}`
  if (value.startsWith('old_no_below_')) return `旧 NO bid 未到 ${value.replace('old_no_below_', '')}`
  if (value.startsWith('new_yes_rise_low=')) return `新 YES 35s 涨幅不足 ${value.split('=')[1]}`
  if (value === 'missing_new_yes_confirm_lookback') return '缺少新 YES 35s 前确认样本'
  if (value.startsWith('new_yes_confirm_rise_low=')) return `新 YES 35s 确认涨幅不足 ${value.split('=')[1]}`
  if (value.startsWith('old_no_rise_low=')) return `旧 NO 35s 涨幅不足 ${value.split('=')[1]}`
  if (value === 'missing_new_yes_lookback') return '缺少新 YES 35s 前样本'
  if (value === 'missing_old_no_lookback') return '缺少旧 NO 35s 前样本'
  if (value === 'missing_new_yes_lookback_for_preprice') return '缺少新 YES 35s 前预热样本'
  if (value === 'missing_old_no_lookback_for_preprice') return '缺少旧 NO 35s 前预热样本'
  if (value.startsWith('new_yes_lookback_high=')) return `新 YES 35s 前已高位 ${value.split('=')[1]}`
  if (value.startsWith('old_no_lookback_high=')) return `旧 NO 35s 前已高位 ${value.split('=')[1]}`
  if (value.startsWith('new_yes_prepriced=')) return `新 YES 已提前高位 ${value.split('=')[1]}`
  if (value.startsWith('entry_too_high=')) return `买旧 NO 追价过高 ${value.split('=')[1]}`
  return value
}

function parseReasons(value: string) {
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function parseSnapshot(value: string) {
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function snapshotNumber(snapshot: Record<string, unknown>, key: string) {
  const value = snapshot[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function signalKindFromReasons(reasons: string[]) {
  return reasons.includes('signal_type=early') ? 'early' : 'formal'
}

function switchDirectionFromReasons(reasons: string[]) {
  return reasons.includes('switch_direction=down') ? 'down' : 'up'
}

function parseMomentumReason(reasons: string[], kind: 'early' | 'formal') {
  const prefix = kind === 'early' ? 'early_momentum_window=' : 'momentum_window='
  const reason = reasons.find((item) => item.startsWith(prefix))
  if (!reason) return null
  const parts = reason.split(/\s+/)
  const window = parts[0]?.replace(prefix, '') || '--'
  const newYesRise = parts.find((part) => part.startsWith('new_yes_rise='))?.split('=')[1] ?? 'na'
  const oldNoRise = parts.find((part) => part.startsWith('old_no_rise='))?.split('=')[1] ?? 'na'
  return {
    window,
    newYesRise: newYesRise === 'na' ? null : Number(newYesRise),
    oldNoRise: oldNoRise === 'na' ? null : Number(oldNoRise),
  }
}

function buildSignalRuleChecks(signal: ShadowSignal) {
  const reasons = parseReasons(signal.reasons_json)
  const signalKind = signalKindFromReasons(reasons)
  const momentumReason = parseMomentumReason(reasons, signalKind)
  const hasNewYesRise = typeof signal.new_yes_rise === 'number' && Number.isFinite(signal.new_yes_rise)
  const hasOldNoRise = typeof signal.old_no_rise === 'number' && Number.isFinite(signal.old_no_rise)
  const hasMomentumSample = hasNewYesRise || hasOldNoRise
  const newYesConfirmOk =
    typeof signal.new_yes_now === 'number' &&
    signal.new_yes_now >= signalRuleThresholds.newYesBid &&
    (!hasNewYesRise || (signal.new_yes_rise ?? 0) >= signalRuleThresholds.newYesConfirmRise)
  const momentumOk =
    Boolean(momentumReason) ||
    (hasNewYesRise && (signal.new_yes_rise ?? 0) > signalRuleThresholds.newYesStrongRise) ||
    (hasOldNoRise && (signal.old_no_rise ?? 0) > signalRuleThresholds.oldNoStrongRise)
  const historyRequiredCount = signal.old_yes_history_required_count_30m || signalRuleThresholds.oldYesHistorySampleCount30m
  const historyOk =
    signal.old_yes_history_sample_count_30m >= historyRequiredCount &&
    typeof signal.old_yes_history_median_30m === 'number' &&
    signal.old_yes_history_median_30m >= signalRuleThresholds.oldYesHistoryMedian30m
  const historyRule = {
    title: '旧 YES 30m 主线',
    ok: historyOk,
    value: `30m 中位 ${formatPrice(signal.old_yes_history_median_30m)}，样本 ${signal.old_yes_history_sample_count_30m}/${historyRequiredCount}`,
    threshold: `中位 >= ${formatPrice(signalRuleThresholds.oldYesHistoryMedian30m)}，样本 >= ${historyRequiredCount}`,
    note: '确认旧桶 YES 在触发前半小时是被市场长期看好的主线。',
  }

  if (signalKind === 'early') {
    const earlyMomentumOk =
      Boolean(momentumReason) ||
      (hasNewYesRise && (signal.new_yes_rise ?? 0) > signalRuleThresholds.earlyRise) ||
      (hasOldNoRise && (signal.old_no_rise ?? 0) > signalRuleThresholds.earlyRise)

    return [
      {
        title: '旧桶 NO 开始异动',
        ok: typeof signal.old_no_now === 'number' && signal.old_no_now >= signalRuleThresholds.earlyOldNoBid,
        value: `旧 NO bid ${formatPrice(signal.old_no_now)}`,
        threshold: `要求 >= ${formatPrice(signalRuleThresholds.earlyOldNoBid)}`,
        note: '早期层不等旧 NO 到 55c，先抓 45c 以上的启动段。',
      },
      {
        title: '新桶 YES 有初步确认',
        ok: typeof signal.new_yes_now === 'number' && signal.new_yes_now >= signalRuleThresholds.earlyNewYesBid,
        value: `新 YES bid ${formatPrice(signal.new_yes_now)}`,
        threshold: `要求 >= ${formatPrice(signalRuleThresholds.earlyNewYesBid)}`,
        note: '新温度桶不能完全没跟上，否则容易只是旧 NO 单边跳动。',
      },
      {
        title: '盘口启动异动',
        ok: earlyMomentumOk,
        value: momentumReason
          ? `${momentumReason.window} 命中：新 YES ${formatSigned(momentumReason.newYesRise)}；旧 NO ${formatSigned(momentumReason.oldNoRise)}`
          : `新 YES 35s 涨幅 ${hasNewYesRise ? formatSigned(signal.new_yes_rise) : '缺样本'}；旧 NO 35s 涨幅 ${hasOldNoRise ? formatSigned(signal.old_no_rise) : '缺样本'}`,
        threshold: '要求 5s / 15s / 35s 任一窗口 > +30c',
        note: momentumReason
          ? `早期雷达由 ${momentumReason.window} 窗口触发。`
          : hasMomentumSample
            ? `早期雷达要求出现明确异动。新 YES ${formatDeltaToThreshold(signal.new_yes_rise, signalRuleThresholds.earlyRise, true)}，旧 NO ${formatDeltaToThreshold(signal.old_no_rise, signalRuleThresholds.earlyRise, true)}。`
          : '没有 35s 前样本时不会产生新信号。',
      },
      {
        title: '还没追太贵',
        ok: typeof signal.simulated_entry_price === 'number' && signal.simulated_entry_price <= signalRuleThresholds.earlyMaxEntry,
        value: `买旧 NO ask ${formatPrice(signal.simulated_entry_price)}`,
        threshold: `要求 <= ${formatPrice(signalRuleThresholds.earlyMaxEntry)}`,
        note: '早期层目标是在 80c 之前捕捉，不是等确认完成。',
      },
      historyRule,
    ]
  }

  return [
    {
      title: '旧桶 NO 买盘够强',
      ok: typeof signal.old_no_now === 'number' && signal.old_no_now >= signalRuleThresholds.oldNoBid,
      value: `旧 NO bid ${formatPrice(signal.old_no_now)}`,
      threshold: `要求 >= ${formatPrice(signalRuleThresholds.oldNoBid)}`,
      note: '旧温度桶被否定，说明盘口在押更高温度。',
    },
    {
      title: '新桶 YES 有确认',
      ok: newYesConfirmOk,
      value: `新 YES bid ${formatPrice(signal.new_yes_now)}，35s 涨幅 ${hasNewYesRise ? formatSigned(signal.new_yes_rise) : '缺样本'}`,
      threshold: `要求 bid >= ${formatPrice(signalRuleThresholds.newYesBid)}；有样本时涨幅 >= ${formatSigned(signalRuleThresholds.newYesConfirmRise)}`,
      note: hasNewYesRise ? '新温度桶也在跟随上涨。' : '没有 35s 前样本，本条只按当前新 YES 价格判断。',
    },
    {
      title: '盘口强异动',
      ok: momentumOk,
      value: momentumReason
        ? `${momentumReason.window} 命中：新 YES ${formatSigned(momentumReason.newYesRise)}；旧 NO ${formatSigned(momentumReason.oldNoRise)}`
        : `新 YES 35s 涨幅 ${hasNewYesRise ? formatSigned(signal.new_yes_rise) : '缺样本'}；旧 NO 35s 涨幅 ${hasOldNoRise ? formatSigned(signal.old_no_rise) : '缺样本'}`,
      threshold: '要求 5s / 15s / 35s 任一窗口 > +30c',
      note: momentumReason
        ? `正式强异动由 ${momentumReason.window} 窗口触发。`
        : hasMomentumSample
          ? `正式信号只认强异动。新 YES ${formatDeltaToThreshold(signal.new_yes_rise, signalRuleThresholds.newYesStrongRise, true)}，旧 NO ${formatDeltaToThreshold(signal.old_no_rise, signalRuleThresholds.oldNoStrongRise, true)}。`
        : '没有 35s 前样本时不会产生新信号；旧数据可能来自上一次规则版本。',
    },
    {
      title: '买旧 NO 不太贵',
      ok: typeof signal.simulated_entry_price === 'number' && signal.simulated_entry_price <= signalRuleThresholds.maxEntry,
      value: `买旧 NO ask ${formatPrice(signal.simulated_entry_price)}`,
      threshold: `要求 <= ${formatPrice(signalRuleThresholds.maxEntry)}`,
      note: '这里用 ask，因为真实 taker 买入旧 NO 要扫卖单。',
    },
    historyRule,
  ]
}

function buildSignalSummary(signal: ShadowSignal, reasons: string[], followups: ShadowFollowup[] = []) {
  const kind = signalKindFromReasons(reasons)
  const direction = switchDirectionFromReasons(reasons)
  const momentum = parseMomentumReason(reasons, kind)
  const snapshot = parseSnapshot(signal.snapshot_json)
  const newYes5s = snapshotNumber(snapshot, 'newYesLookback5s')
  const oldNo5s = snapshotNumber(snapshot, 'oldNoLookback5s')
  const newYes15s = snapshotNumber(snapshot, 'newYesLookback15s')
  const oldNo15s = snapshotNumber(snapshot, 'oldNoLookback15s')
  const followup30 = followups.find((item) => item.seconds_after === 30)
  const followup120 = followups.find((item) => item.seconds_after === 120)

  return {
    kind,
    direction,
    momentumWindow: momentum?.window ?? '--',
    rows: [
      { label: '触发时间', value: formatTime(signal.triggered_at) },
      { label: '切换方向', value: `${direction === 'down' ? '下跳' : '上跳'} ${signal.old_line_label} → ${signal.new_line_label}` },
      { label: '买入目标', value: `旧 NO @ ${formatPrice(signal.simulated_entry_price)}` },
      { label: '当前盘口', value: `新 YES ${formatPrice(signal.new_yes_now)} / 旧 NO ${formatPrice(signal.old_no_now)}` },
      { label: '5s 涨幅', value: `新 YES ${formatSigned(diffForDisplay(signal.new_yes_now, newYes5s))} / 旧 NO ${formatSigned(diffForDisplay(signal.old_no_now, oldNo5s))}` },
      { label: '15s 涨幅', value: `新 YES ${formatSigned(diffForDisplay(signal.new_yes_now, newYes15s))} / 旧 NO ${formatSigned(diffForDisplay(signal.old_no_now, oldNo15s))}` },
      { label: '35s 涨幅', value: `新 YES ${formatSigned(signal.new_yes_rise)} / 旧 NO ${formatSigned(signal.old_no_rise)}` },
      { label: '后续表现', value: `30s ${formatSigned(followup30?.paper_pnl)} / 120s ${formatSigned(followup120?.paper_pnl)}` },
    ],
  }
}

function diffForDisplay(current: number | null | undefined, previous: number | null | undefined) {
  return typeof current === 'number' && typeof previous === 'number' ? current - previous : null
}

function StatCard({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs text-gray-500">{label}</div>
          <div className="mt-0.5 text-xl font-semibold leading-tight text-gray-900">{value}</div>
        </div>
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-gray-100 text-gray-700">{icon}</div>
      </div>
      {hint ? <div className="mt-1 text-xs text-gray-500">{hint}</div> : null}
    </div>
  )
}

export default function WeatherShadowPage() {
  const [status, setStatus] = useState<ShadowStatusResponse['status'] | null>(null)
  const [report, setReport] = useState<NonNullable<ShadowReportResponse['report']> | null>(null)
  const [signals, setSignals] = useState<ShadowSignal[]>([])
  const [rejected, setRejected] = useState<ShadowRejected[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<SignalDetailResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showRejected, setShowRejected] = useState(false)

  const selectedSignal = detail?.signal ?? signals.find((signal) => signal.id === selectedId) ?? null
  const reasons = useMemo(() => (selectedSignal ? parseReasons(selectedSignal.reasons_json) : []), [selectedSignal])
  const selectedSignalKind = useMemo(() => signalKindFromReasons(reasons), [reasons])
  const selectedSwitchDirection = useMemo(() => switchDirectionFromReasons(reasons), [reasons])
  const ruleChecks = useMemo(() => (selectedSignal ? buildSignalRuleChecks(selectedSignal) : []), [selectedSignal])
  const signalSummary = useMemo(
    () => (selectedSignal ? buildSignalSummary(selectedSignal, reasons, detail?.followups ?? []) : null),
    [detail?.followups, reasons, selectedSignal],
  )
  const selectedOrder = detail?.orders?.[0] ?? null

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [statusRes, reportRes, signalsRes, rejectedRes] = await Promise.all([
        fetch('/api/weather-shadow/status', { cache: 'no-store' }),
        fetch('/api/weather-shadow/report', { cache: 'no-store' }),
        fetch('/api/weather-shadow/signals?limit=100', { cache: 'no-store' }),
        fetch('/api/weather-shadow/rejected?limit=100', { cache: 'no-store' }),
      ])
      const statusJson = (await statusRes.json()) as ShadowStatusResponse
      const reportJson = (await reportRes.json()) as ShadowReportResponse
      const signalsJson = (await signalsRes.json()) as SignalsResponse
      const rejectedJson = (await rejectedRes.json()) as RejectedResponse
      if (!statusJson.success) throw new Error(statusJson.detail || statusJson.error || 'status failed')
      if (!reportJson.success) throw new Error(reportJson.detail || reportJson.error || 'report failed')
      if (!signalsJson.success) throw new Error(signalsJson.detail || signalsJson.error || 'signals failed')
      if (!rejectedJson.success) throw new Error(rejectedJson.detail || rejectedJson.error || 'rejected failed')
      setStatus(statusJson.status ?? null)
      setReport(reportJson.report ?? null)
      setSignals(signalsJson.signals ?? [])
      setRejected(rejectedJson.rejected ?? [])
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
    const response = await fetch(`/api/weather-shadow/signals/${selectedSignal.id}/label`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    })
    const json = (await response.json()) as { success: boolean; error?: string; detail?: string }
    if (!json.success) {
      setError(json.detail || json.error || '标注失败')
      return
    }
    await loadOverview()
    await loadDetail(selectedSignal.id)
  }

  useEffect(() => {
    loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (selectedId) loadDetail(selectedId)
  }, [loadDetail, selectedId])

  const followup30 = report?.followups.find((item) => item.seconds_after === 30)
  const followup120 = report?.followups.find((item) => item.seconds_after === 120)
  const runtime = status?.details
  const wsAgeSeconds = secondsSince(runtime?.lastWsMessageAt)
  const wsStale = Boolean(runtime?.lastWsMessageAt && wsAgeSeconds != null && wsAgeSeconds > 120)
  const workerHealthy = Boolean(status?.enabled && !wsStale)

  return (
    <PCLayout>
      <div className="mx-auto max-w-7xl px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-gray-950">Weather Shadow</h1>
          </div>
          <button
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>

        {error ? (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        ) : null}

        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
          <StatCard
            icon={workerHealthy ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-gray-500" />}
            label="Worker"
            value={workerHealthy ? '运行中' : status?.enabled ? 'WS 延迟' : '未运行'}
            hint={`心跳 ${formatAge(status?.lastHeartbeatAt)}`}
          />
          <StatCard icon={<Database className="h-4 w-4" />} label="信号数" value={String(report?.totals.total ?? 0)} hint="已入库候选" />
          <StatCard icon={<Activity className="h-4 w-4" />} label="平均分" value={report?.totals.avg_score == null ? '--' : report.totals.avg_score.toFixed(1)} />
          <StatCard
            icon={<Clock className="h-4 w-4" />}
            label="30s 胜率"
            value={followup30 && followup30.total ? `${Math.round((followup30.win_count / followup30.total) * 100)}%` : '--'}
            hint={followup30 ? `样本 ${followup30.total}，均值 ${formatSigned(followup30.avg_pnl)}` : '暂无 follow-up'}
          />
          <StatCard
            icon={<Tag className="h-4 w-4" />}
            label="待标注"
            value={String(report?.totals.unlabeled_count ?? 0)}
            hint={`真 ${report?.totals.true_switch_count ?? 0} / 假 ${report?.totals.fake_switch_count ?? 0}`}
          />
        </div>

        <section className="mt-3 rounded-lg border border-gray-200 bg-white px-3 py-2.5">
          <div className="grid gap-2 text-xs md:grid-cols-4">
            <div className="rounded-md bg-gray-50 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">WS</span>
                <span className={`font-semibold ${wsStale ? 'text-amber-700' : 'text-gray-900'}`}>{wsStale ? 'stale' : runtime?.wsStatus ?? '--'}</span>
              </div>
              <div className="mt-0.5 text-gray-500">消息 {formatAge(runtime?.lastWsMessageAt)}</div>
            </div>
            <div className="rounded-md bg-gray-50 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">市场</span>
                <span className="font-semibold text-gray-900">{runtime?.discoveredGroupCount ?? 0} / {runtime?.discoveredCityCount ?? 0}</span>
              </div>
              <div className="mt-0.5 text-gray-500">
                assets {runtime?.subscribedAssetCount ?? 0}
                {runtime?.skippedInactiveLocalTimeCityCount ? ` / 夜间跳过 ${runtime.skippedInactiveLocalTimeCityCount}` : ''}
              </div>
            </div>
            <div className="rounded-md bg-gray-50 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">评估 pair</span>
                <span className="font-semibold text-gray-900">{runtime?.evaluatedPairCount ?? 0}</span>
              </div>
              <div className="mt-0.5 text-gray-500">武装 {runtime?.armedPairCount ?? 0} / 补评估 {runtime?.trailingEvaluateCount ?? 0}</div>
            </div>
            <div className="rounded-md bg-gray-50 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-500">未通过</span>
                <span className="font-semibold text-gray-900">{runtime?.belowScoreCount ?? 0}</span>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2 text-gray-500">
                <span>摘要 {formatAge(runtime?.lastEvalSummaryAt)}</span>
                <span>regions {runtime?.regions?.join(', ') || '--'}</span>
              </div>
            </div>
          </div>
          {runtime?.skippedInactiveLocalTimeCities?.length ? (
            <div className="mt-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-800">
              <span className="font-semibold">夜间过滤：</span>
              {runtime.skippedInactiveLocalTimeCities.join(', ')}
            </div>
          ) : null}
          {wsStale ? <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">WebSocket 已超过 120 秒没有新盘口消息，worker 会自动重连；如果持续出现，说明 Polymarket WS 或网络不稳定。</div> : null}
          {status?.lastError ? <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{status.lastError}</div> : null}
          {runtime?.topRejected?.length ? (
            <div className="mt-4">
              <div className="mb-2 text-xs font-semibold text-gray-700">Top rejected 实时内存</div>
              <div className="grid gap-2">
                {runtime.topRejected.map((item, index) => {
                  const eventHref = polymarketEventHref(item.eventSlug)
                  const direction = switchDirectionFromReasons(item.reasons)
                  return (
                  <div key={`${direction}-${item.city}-${item.oldLine}-${item.newLine}-${index}`} className="rounded-lg border border-gray-100 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="rounded-md bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">
                          {direction === 'down' ? '下跳' : '上跳'}
                        </span>
                        {eventHref ? (
                          <a
                            href={eventHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-gray-900 hover:text-teal-700"
                          >
                            {item.city}: {item.oldLine} → {item.newLine}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <div className="font-semibold text-gray-900">
                            {item.city}: {item.oldLine} → {item.newLine}
                          </div>
                        )}
                      </div>
                      <div className="rounded-md bg-gray-900 px-2 py-1 font-semibold text-white">
                        {item.passed ?? Math.round((item.score / 100) * 4)}/{item.total ?? 4}
                      </div>
                    </div>
                    <div className="mt-2 text-gray-600">已满足：{item.reasons.map(describeCondition).join('，') || '--'}</div>
                    <div className="mt-1 text-gray-500">未满足：{item.missing.map(describeCondition).join('，') || '--'}</div>
                  </div>
                  )
                })}
              </div>
            </div>
          ) : null}
          <div className="mt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-gray-700">落选记录 已入库</div>
              <div className="flex items-center gap-2">
                <div className="text-xs text-gray-500">最近 {rejected.length} 条</div>
                <button
                  type="button"
                  onClick={() => setShowRejected((value) => !value)}
                  className="h-7 rounded-md border border-gray-200 bg-white px-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  {showRejected ? '隐藏' : '展开'}
                </button>
              </div>
            </div>
            {showRejected && rejected.length ? (
              <div className="grid gap-2">
                {rejected.slice(0, 8).map((item) => {
                  const eventHref = polymarketEventHref(item.event_slug)
                  const reasons = parseReasons(item.reasons_json)
                  const missing = parseReasons(item.missing_json)
                  const direction = switchDirectionFromReasons(reasons)
                  return (
                    <div key={item.id} className="rounded-lg border border-gray-100 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="rounded-md bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">
                            {direction === 'down' ? '下跳' : '上跳'}
                          </span>
                          {eventHref ? (
                            <a
                              href={eventHref}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-gray-900 hover:text-teal-700"
                            >
                              {item.city_name}: {item.old_line_label} → {item.new_line_label}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <div className="font-semibold text-gray-900">
                              {item.city_name}: {item.old_line_label} → {item.new_line_label}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-gray-400">{formatTime(item.rejected_at)}</span>
                          <span className="rounded-md bg-gray-900 px-2 py-1 font-semibold text-white">
                            {item.passed}/{item.total}
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 text-gray-600">已满足：{reasons.map(describeCondition).join('，') || '--'}</div>
                      <div className="mt-1 text-gray-500">未满足：{missing.map(describeCondition).join('，') || '--'}</div>
                    </div>
                  )
                })}
              </div>
            ) : showRejected ? (
              <div className="rounded-lg border border-dashed border-gray-200 px-3 py-4 text-center text-xs text-gray-500">
                暂无入库落选记录
              </div>
            ) : null}
          </div>
        </section>

        <div className="mt-5 grid gap-5 lg:grid-cols-[420px_minmax(0,1fr)]">
          <section className="rounded-lg border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-4 py-3">
              <div className="text-sm font-semibold text-gray-900">信号列表</div>
            </div>
            <div className="max-h-[680px] overflow-auto">
              {signals.length ? (
                signals.map((signal) => {
                  const signalReasons = parseReasons(signal.reasons_json)
                  const signalKind = signalKindFromReasons(signalReasons)
                  const signalDirection = switchDirectionFromReasons(signalReasons)
                  return (
                  <button
                    key={signal.id}
                    onClick={() => setSelectedId(signal.id)}
                    className={`block w-full border-b border-gray-100 px-4 py-3 text-left hover:bg-gray-50 ${
                      selectedId === signal.id ? 'bg-teal-50' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-2">
                          <div className="truncate text-sm font-semibold text-gray-900">{signal.city_name}</div>
                          <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${signalKind === 'early' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                            {signalKind === 'early' ? '早期' : '正式'}
                          </span>
                          <span className="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">
                            {signalDirection === 'down' ? '下跳' : '上跳'}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-xs text-gray-500">
                          {signal.old_line_label} → {signal.new_line_label}
                        </div>
                      </div>
                      <div className={`shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-white ${signalKind === 'early' ? 'bg-amber-600' : 'bg-gray-900'}`}>{signal.score}</div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs text-gray-600">
                      <span>新YES {formatPrice(signal.new_yes_now)}</span>
                      <span>旧NO {formatPrice(signal.old_no_now)}</span>
                      <span>买旧NO {formatPrice(signal.simulated_entry_price)}</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-3 text-xs text-gray-400">
                      <span>{formatTime(signal.triggered_at)}</span>
                      <span>{signal.manual_label ?? '未标注'}</span>
                    </div>
                  </button>
                  )
                })
              ) : (
                <div className="px-4 py-10 text-center text-sm text-gray-500">暂无信号</div>
              )}
            </div>
          </section>

          <section className="rounded-lg border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-5 py-4">
              <div className="text-sm font-semibold text-gray-900">信号详情</div>
            </div>
            {selectedSignal ? (
              <div className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-xl font-semibold text-gray-950">{selectedSignal.city_name}</div>
                      <span className={`rounded-md px-2 py-1 text-xs font-semibold ${selectedSignalKind === 'early' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                        {selectedSignalKind === 'early' ? '早期异动' : '正式信号'}
                      </span>
                      <span className="rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-700">
                        {selectedSwitchDirection === 'down' ? '下跳' : '上跳'}
                      </span>
                      {polymarketEventHref(selectedSignal.event_slug) ? (
                        <a
                          href={polymarketEventHref(selectedSignal.event_slug) ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-700 hover:border-teal-200 hover:bg-teal-50 hover:text-teal-700"
                        >
                          打开 Polymarket
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : null}
                    </div>
                    <div className="mt-1 text-sm text-gray-500">{selectedSignal.event_title || selectedSignal.event_slug}</div>
                  </div>
                  <div className="rounded-lg bg-gray-950 px-3 py-2 text-center text-white">
                    <div className="text-xs text-gray-300">score</div>
                    <div className="text-2xl font-semibold">{selectedSignal.score}</div>
                  </div>
                </div>

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-gray-900">触发摘要</div>
                    <div className={`rounded-md px-2 py-1 text-xs font-semibold ${selectedSignalKind === 'early' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                      命中窗口 {signalSummary?.momentumWindow ?? '--'}
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {signalSummary?.rows.map((row) => (
                      <div key={row.label} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                        <div className="shrink-0 text-xs text-gray-500">{row.label}</div>
                        <div className="min-w-0 text-right font-medium text-gray-900">{row.value}</div>
                      </div>
                    ))}
                  </div>
                  {followup120 ? (
                    <div className="mt-3 text-xs text-gray-500">
                      全部 120s 汇总：样本 {followup120.total}，胜率 {followup120.total ? Math.round((followup120.win_count / followup120.total) * 100) : 0}%，均值 {formatSigned(followup120.avg_pnl)}
                    </div>
                  ) : null}
                </div>

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-gray-900">实盘订单</div>
                    {selectedOrder ? (
                      <span className={`rounded-md px-2 py-1 text-xs font-semibold ${orderStatusClass(selectedOrder.status)}`}>
                        {describeOrderStatus(selectedOrder.status)}
                      </span>
                    ) : (
                      <span className="rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-700">暂无记录</span>
                    )}
                  </div>
                  {selectedOrder ? (
                    <>
                      <div className="mt-3 grid gap-2 md:grid-cols-2">
                        <div className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                          <span className="text-xs text-gray-500">动作</span>
                          <span className="font-medium text-gray-900">{selectedOrder.side} 旧桶 {selectedOrder.outcome}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                          <span className="text-xs text-gray-500">金额 / 类型</span>
                          <span className="font-medium text-gray-900">{formatUsd(selectedOrder.notional_usd)} / {selectedOrder.order_type}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                          <span className="text-xs text-gray-500">观察 ask / 上限</span>
                          <span className="font-medium text-gray-900">{formatPrice(selectedOrder.observed_ask)} / {formatPrice(selectedOrder.price_cap)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                          <span className="text-xs text-gray-500">尝试时间</span>
                          <span className="font-medium text-gray-900">{formatTime(selectedOrder.attempted_at)}</span>
                        </div>
                      </div>
                      <div className="mt-3 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
                        原因：{describeOrderReason(selectedOrder.reason)}
                      </div>
                      {selectedOrder.error ? (
                        <div className="mt-2 max-h-32 overflow-auto rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
                          {selectedOrder.error}
                        </div>
                      ) : null}
                      <div className="mt-2 break-all rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">
                        tokenId: {selectedOrder.token_id}
                      </div>
                    </>
                  ) : (
                    <div className="mt-3 rounded-lg bg-gray-50 px-3 py-4 text-center text-xs text-gray-500">
                      新版本部署并重启 worker 后，新触发的信号会在这里显示下单结果。
                    </div>
                  )}
                </div>

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="text-sm font-semibold text-gray-900">规则判定</div>
                  <div className="mt-1 text-xs text-gray-500">
                    当前做{selectedSwitchDirection === 'down' ? '下跳' : '上跳'}切换：从 {selectedSignal.old_line_label} 切到 {selectedSignal.new_line_label}，影子买入旧桶 NO。{selectedSignalKind === 'early' ? '这条是早期雷达，不等于正式下单信号。' : '这条满足正式信号阈值。'}
                  </div>
                  <div className={`mt-3 rounded-lg px-3 py-2 text-xs ${selectedSignalKind === 'early' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
                    {selectedSignalKind === 'early'
                      ? '早期异动标准：5s / 15s / 35s 任一窗口 > +30c；买旧 NO ask <= 80c。'
                      : '正式强异动标准：5s / 15s / 35s 任一窗口 > +30c；买旧 NO ask <= 85c。'}
                  </div>
                  <div className="mt-3 grid gap-2">
                    {ruleChecks.map((rule, index) => (
                      <div key={rule.title} className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm font-semibold text-gray-900">
                            {index + 1}. {rule.title}
                          </div>
                          <div className={`rounded-md px-2 py-1 text-xs font-semibold ${rule.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                            {rule.ok ? '通过' : '未通过'}
                          </div>
                        </div>
                        <div className="mt-2 grid gap-1 text-xs text-gray-600 md:grid-cols-2">
                          <div>当前：{rule.value}</div>
                          <div>阈值：{rule.threshold}</div>
                        </div>
                        <div className="mt-1 text-xs text-gray-500">{rule.note}</div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 border-t border-gray-100 pt-3">
                    <div className="text-xs font-semibold text-gray-700">原始记录</div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {reasons.length ? reasons.map((reason) => <span key={reason} className="rounded-md bg-white px-2 py-1 text-xs text-gray-600 ring-1 ring-gray-100">{describeCondition(reason)}</span>) : <span className="text-sm text-gray-500">暂无</span>}
                    </div>
                  </div>
                </div>

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="text-sm font-semibold text-gray-900">人工标注</div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {labelOptions.map((option) => (
                      <button
                        key={option.label}
                        onClick={() => labelSignal(option.label)}
                        className={`h-9 rounded-lg border px-3 text-sm font-medium ${
                          selectedSignal.manual_label === option.label
                            ? 'border-teal-600 bg-teal-50 text-teal-700'
                            : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        {option.text}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="px-5 py-20 text-center text-sm text-gray-500">选择一条信号查看详情</div>
            )}
          </section>
        </div>
      </div>
    </PCLayout>
  )
}
