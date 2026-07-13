'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Clock, ExternalLink, RefreshCw, XCircle } from 'lucide-react'

import { useWeatherCities } from '@/app/weather-analysis/useWeatherCities'
import { formatLocalDate, formatLocalTime, formatTimeOnly, getFormattedDateForUrl } from '@/app/weatherlist/helpers'
import type { City } from '@/app/weatherlist/types'
import { PCLayout } from '@/components/layout/PCLayout'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'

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
      signalCount: number
      regions: string[]
    }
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
  old_yes_now: number | null
  old_no_now: number | null
  old_yes_lookback: number | null
  old_yes_fall: number | null
  simulated_entry_price: number | null
  score: number
  reasons_json: string
  snapshot_json: string
  manual_label: string | null
  triggered_at: string
  flash_trade_confirmation?: FlashTradeConfirmation | null
}

type ShadowFollowup = {
  id: number
  signal_id: number
  seconds_after: number
  checked_at: string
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
  tradeConfirmation?: FlashTradeConfirmation | null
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

type FlashTradeConfirmationStatus = 'pending' | 'confirmed' | 'unconfirmed'

type FlashTradeConfirmation = {
  id: number
  signal_id: number
  status: FlashTradeConfirmationStatus
  target_no_price: number | null
  target_yes_price: number | null
  price_band: number
  min_notional: number
  pre_window_json: string
  post_window_json: string
  matched_trades_json: string
  checked_at: string | null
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

type FlashTradeConfirmationTrade = {
  assetId: string
  tokenSide: 'YES' | 'NO'
  tradeSide: 'BUY' | 'SELL'
  price: number
  size: number
  notional: number
  tradeTimestamp: string
}

type FlashTradeConfirmationWindow = {
  from: string
  to: string
  tradeCount: number
  notional: number
  trades: FlashTradeConfirmationTrade[]
}

function parseConfirmationWindow(value: string | null | undefined): FlashTradeConfirmationWindow | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') return null
    const item = parsed as Record<string, unknown>
    const trades = Array.isArray(item.trades)
      ? item.trades
          .map((trade) => {
            if (!trade || typeof trade !== 'object') return null
            const row = trade as Record<string, unknown>
            const tokenSide = row.tokenSide === 'YES' || row.tokenSide === 'NO' ? row.tokenSide : null
            const tradeSide = row.tradeSide === 'BUY' || row.tradeSide === 'SELL' ? row.tradeSide : null
            if (!tokenSide || !tradeSide) return null
            return {
              assetId: typeof row.assetId === 'string' ? row.assetId : '',
              tokenSide,
              tradeSide,
              price: typeof row.price === 'number' ? row.price : 0,
              size: typeof row.size === 'number' ? row.size : 0,
              notional: typeof row.notional === 'number' ? row.notional : 0,
              tradeTimestamp: typeof row.tradeTimestamp === 'string' ? row.tradeTimestamp : '',
            } satisfies FlashTradeConfirmationTrade
          })
          .filter((trade): trade is FlashTradeConfirmationTrade => Boolean(trade))
      : []
    return {
      from: typeof item.from === 'string' ? item.from : '',
      to: typeof item.to === 'string' ? item.to : '',
      tradeCount: typeof item.tradeCount === 'number' ? item.tradeCount : trades.length,
      notional: typeof item.notional === 'number' ? item.notional : trades.reduce((sum, trade) => sum + trade.notional, 0),
      trades,
    }
  } catch {
    return null
  }
}

function parseConfirmationMatches(value: string | null | undefined) {
  if (!value) return [] as FlashTradeConfirmationTrade[]
  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((trade) => {
        if (!trade || typeof trade !== 'object') return null
        const row = trade as Record<string, unknown>
        const tokenSide = row.tokenSide === 'YES' || row.tokenSide === 'NO' ? row.tokenSide : null
        const tradeSide = row.tradeSide === 'BUY' || row.tradeSide === 'SELL' ? row.tradeSide : null
        if (!tokenSide || !tradeSide) return null
        return {
          assetId: typeof row.assetId === 'string' ? row.assetId : '',
          tokenSide,
          tradeSide,
          price: typeof row.price === 'number' ? row.price : 0,
          size: typeof row.size === 'number' ? row.size : 0,
          notional: typeof row.notional === 'number' ? row.notional : 0,
          tradeTimestamp: typeof row.tradeTimestamp === 'string' ? row.tradeTimestamp : '',
        } satisfies FlashTradeConfirmationTrade
      })
      .filter((trade): trade is FlashTradeConfirmationTrade => Boolean(trade))
  } catch {
    return []
  }
}

function tradeTimeMs(value: string) {
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

const TRADE_CONFIRM_POST_MS = 20_000

function confirmationTiming(confirmation?: FlashTradeConfirmation | null) {
  const preWindow = parseConfirmationWindow(confirmation?.pre_window_json)
  const postWindow = parseConfirmationWindow(confirmation?.post_window_json)
  const matches = parseConfirmationMatches(confirmation?.matched_trades_json)
  const preFrom = preWindow ? tradeTimeMs(preWindow.from) : null
  const preTo = preWindow ? tradeTimeMs(preWindow.to) : null
  const preConfirmed = preFrom != null && preTo != null && matches.some((trade) => {
    const ms = tradeTimeMs(trade.tradeTimestamp)
    return ms != null && ms >= preFrom && ms <= preTo
  })
  const orderConfirmed = preFrom != null && preTo != null && matches.some((trade) => {
    const ms = tradeTimeMs(trade.tradeTimestamp)
    return ms != null && ms >= preFrom && ms <= preTo + TRADE_CONFIRM_POST_MS
  })
  return { preConfirmed, orderConfirmed }
}

type MarketSnapshotLine = {
  label: string
  tempC: number | null
  yesAssetId: string | null
  noAssetId: string | null
  yesBid: number | null
  yesAsk: number | null
  yesPrice: number | null
  noBid: number | null
  noAsk: number | null
  noPrice: number | null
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
        tempC: typeof item.tempC === 'number' ? item.tempC : null,
        yesAssetId: typeof item.yesAssetId === 'string' ? item.yesAssetId : null,
        noAssetId: typeof item.noAssetId === 'string' ? item.noAssetId : null,
        yesBid: typeof item.yesBid === 'number' ? item.yesBid : null,
        yesAsk: typeof item.yesAsk === 'number' ? item.yesAsk : null,
        yesPrice: typeof item.yesPrice === 'number' ? item.yesPrice : null,
        noBid: typeof item.noBid === 'number' ? item.noBid : null,
        noAsk: typeof item.noAsk === 'number' ? item.noAsk : null,
        noPrice: typeof item.noPrice === 'number' ? item.noPrice : null,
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

function formatShares(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0'
  return value >= 100 ? value.toFixed(0) : value.toFixed(2)
}

function MarketSnapshotTable({
  lines,
  focusYesDropLabel,
  focusNoRiseLabel,
}: {
  lines: MarketSnapshotLine[]
  focusYesDropLabel?: string | null
  focusNoRiseLabel?: string | null
}) {
  return (
    <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-gray-100">
      <table className="w-full min-w-[560px] text-left text-xs">
        <thead className="sticky top-0 bg-gray-50 text-gray-500">
          <tr>
            <th className="px-3 py-2 font-medium">档位</th>
            <th className="px-3 py-2 font-medium">YES bid/ask</th>
            <th className="px-3 py-2 font-medium">NO bid/ask</th>
            <th className="px-3 py-2 font-medium">当前价</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.label} className={line.isFocus ? 'bg-rose-50' : 'odd:bg-white even:bg-gray-50/40'}>
              <td className="px-3 py-2 font-semibold text-gray-900">
                <div className="flex items-center gap-2">
                  <span>{line.label}{line.isFocus ? ' *' : ''}</span>
                </div>
              </td>
              <td className="px-3 py-2 text-gray-700">
                {formatPrice(line.yesBid)} / {formatPrice(line.yesAsk)}
                {line.isFocus && focusYesDropLabel ? <span className="ml-2 text-rose-600">{focusYesDropLabel}</span> : null}
              </td>
              <td className="px-3 py-2 text-gray-700">
                {formatPrice(line.noBid)} / {formatPrice(line.noAsk)}
                {line.isFocus && focusNoRiseLabel ? <span className="ml-2 text-rose-600">{focusNoRiseLabel}</span> : null}
              </td>
              <td className="px-3 py-2 text-gray-500">Y {formatPrice(line.yesPrice)} / N {formatPrice(line.noPrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SnapshotMissingNotice({ flash, windowLabel }: { flash: ReturnType<typeof parseFlashCrashReason>; windowLabel?: string | null }) {
  const label = windowLabel ?? flash?.windowLabel ?? '--'
  return (
    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
      <div className="text-sm font-semibold text-amber-900">窗口起点全档位快照缺失</div>
      <div className="mt-1 text-xs text-amber-800">
        这条信号没有保存 {label} 前的全档位 bid/ask 快照。规则判定仍来自窗口价格样本：
        {flash ? ` ${flash.windowLabel} 前 YES ${formatPrice(flash.from)}，当前 YES ${formatPrice(flash.now)}，下跌 ${formatMagnitude(flash.fall)} / ${Math.round((flash.ratio ?? 0) * 100)}%。` : ' --'}
      </div>
      <div className="mt-1 text-xs text-amber-700">
        新版 worker 重启后产生的新信号才会带完整窗口起点快照；旧信号无法回补。
      </div>
    </div>
  )
}

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}c`
}

function formatThresholdPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  const cents = value * 100
  return Number.isInteger(cents) ? `${cents.toFixed(0)}c` : `${cents.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}c`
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
  return date.toLocaleString('zh-CN', { hour12: false })
}

function formatClockMs(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  const ms = String(date.getMilliseconds()).padStart(3, '0')
  return `${hh}:${mm}:${ss}.${ms}`
}

function formatClockSeconds(value: string | null | undefined) {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function formatLatencyMs(from: string | null | undefined, to: string | null | undefined) {
  if (!from || !to) return '--'
  const fromMs = new Date(from).getTime()
  const toMs = new Date(to).getTime()
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return '--'
  const diff = toMs - fromMs
  return `${diff >= 0 ? '+' : ''}${diff}ms`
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

function polymarketEventHref(eventSlug: string | null | undefined) {
  if (!eventSlug) return null
  return `https://polymarket.com/event/${eventSlug}`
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
  const reason = reasons.find((item) => item.startsWith('flash_no_bid_rise_3s ') || item.startsWith('flash_no_bid_rise_5s ') || item.startsWith('flash_no_bid_rise_10s ') || item.startsWith('flash_no_bid_rise_15s ') || item.startsWith('flash_no_bid_rise_20s '))
  if (!reason) return null
  const windowSeconds = reason.startsWith('flash_no_bid_rise_20s ') ? 20 : reason.startsWith('flash_no_bid_rise_15s ') ? 15 : reason.startsWith('flash_no_bid_rise_10s ') ? 10 : reason.startsWith('flash_no_bid_rise_5s ') ? 5 : 3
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

function cityReportWindowText(city: City) {
  const airportCode = city.airportCode?.toUpperCase()
  const rule = airportCode ? REPORT_WINDOW_BY_ICAO[airportCode] : undefined
  if (!airportCode || !rule) return '--'
  return `${airportCode} · UTC ${rule.reportMinutes.map((minute) => `HH:${String(minute).padStart(2, '0')}`).join('/')}`
}

function parseFlashSignalWindow(reasons: string[], strategy: string | null | undefined) {
  const explicit = reasonValue(reasons, 'flash_window')
  const explicitMatch = explicit?.match(/^(\d+)s$/)
  if (explicitMatch) {
    const windowSeconds = Number(explicitMatch[1])
    return { windowSeconds, windowLabel: `${windowSeconds}s` }
  }

  if (strategy === 'no_bid_ask_rise') {
    const noWindow = parseFlashCrashNoMidRiseReason(reasons) ?? parseFlashCrashNoBidRiseReason(reasons) ?? parseFlashCrashNoAskRiseReason(reasons)
    if (noWindow) return { windowSeconds: noWindow.windowSeconds, windowLabel: noWindow.windowLabel }
  }

  const yesWindow = parseFlashCrashReason(reasons)
  return { windowSeconds: yesWindow?.windowSeconds ?? null, windowLabel: yesWindow?.windowLabel ?? null }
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
  return 'bg-slate-100 text-slate-700'
}

function flashListStrategyBadgeClass(strategy: string | null | undefined) {
  if (strategy === 'no_mid_fast_rise' || strategy === 'no_mid_fast_rise_30') return 'bg-rose-100 text-rose-700'
  if (strategy === 'no_mid_fast_reverse_yes_40' || strategy === 'no_mid_fast_reverse_yes_30') return 'bg-violet-100 text-violet-700'
  return flashStrategyBadgeClass(strategy)
}

function orderStatusClass(status: ShadowOrder['status']) {
  if (status === 'submitted') return 'bg-emerald-100 text-emerald-700'
  if (status === 'pending') return 'bg-blue-100 text-blue-700'
  if (status === 'failed') return 'bg-rose-100 text-rose-700'
  return 'bg-gray-100 text-gray-700'
}

function orderStatusText(status: ShadowOrder['status']) {
  if (status === 'submitted') return '已提交'
  if (status === 'pending') return '提交中'
  if (status === 'failed') return '失败'
  return '跳过'
}

function orderReasonText(reason: string | null | undefined) {
  const map: Record<string, string> = {
    real_order_disabled: '真实下单总开关关闭，仅记录信号',
    flash_crash_execution_disabled: '闪崩信号下单关闭',
    flash_crash_strategy_execution_disabled: '该策略真实下单关闭',
    flash_crash_20s_simulation_only: '20s 闪崩仅模拟',
    flash_crash_window_real_order_disabled: '该策略窗口仅模拟，不真实下单',
    flash_crash_window_simulation_only: '城市报时窗口外，仅模拟',
    flash_crash_no_bid_too_low: 'NO bid 低于 50c，仅模拟',
    flash_crash_no_bid_rise_too_low: 'NO bid 上涨不足，仅模拟',
    flash_crash_fast_no_bid_rise_too_low: 'NO Mid极速40：NO bid 涨幅不足 20c，仅模拟',
    flash_crash_fast30_no_bid_rise_too_low: 'NO Mid极速30：NO bid 涨幅不足 10c，仅模拟',
    flash_crash_fast30_real_disabled: 'NO Mid极速30 实盘开关关闭，仅记录信号',
    flash_crash_reverse_yes_real_disabled: 'NO Mid反向YES 实盘开关关闭，仅记录信号',
    flash_crash_no_spread_too_wide: 'NO spread 过宽，仅模拟',
    flash_crash_ask_rebound_too_fast: 'YES ask 急拉回去，仅模拟',
    flash_crash_trade_confirmation_missing: '20s 内缺少有效成交确认，仅模拟',
    flash_crash_not_lowest_line: '非最低档位，仅模拟',
    flash_crash_city_disabled: '城市已禁用实盘，仅模拟',
    invalid_notional: '下单金额无效',
    invalid_max_spend: '总支出上限小于买入金额',
    missing_old_no_ask: '缺少 NO ask，无法 taker 买入',
    price_above_cap: '买 NO ask 超过价格上限',
    resting_limit_price_invalid: '挂单 mid 价格无效',
    reverse_yes_bid_missing: 'YES bid 缺失，未提交买单',
    reverse_yes_bid_above_cap: 'YES bid 高于 25c 入场门槛，未提交买单',
    reverse_yes_ask_missing: '历史记录：YES ask 缺失，未提交买单',
    reverse_yes_ask_above_cap: '历史记录：YES ask 高于旧版 25c 上限，未提交买单',
    resting_limit_size_invalid: '挂单 shares 无效',
    placing_market_order: '正在提交 Polymarket market order',
    place_market_order_ok: 'Polymarket 已接受下单请求',
    place_market_order_failed: 'Polymarket 下单失败',
    placing_limit_order: '正在提交 Polymarket GTD 挂单',
    place_limit_order_ok: 'Polymarket 已接受 GTD 挂单',
    place_limit_order_failed: 'Polymarket GTD 挂单失败',
    limit_order_cancel_requested: '60s 后已请求撤销挂单',
    limit_order_cancel_failed: '60s 后撤销挂单失败',
  }
  return reason ? map[reason] ?? reason : '--'
}

function orderRecordBadge(order?: ShadowOrder | null) {
  if (!order) return { label: '待记录', detail: '订单状态未加载', className: 'bg-gray-100 text-gray-500' }
  if (order.status === 'submitted') {
    return { label: '已下单', detail: orderReasonText(order.reason), className: 'bg-emerald-100 text-emerald-700' }
  }
  if (order.status === 'pending') {
    return { label: '提交中', detail: orderReasonText(order.reason), className: 'bg-blue-100 text-blue-700' }
  }
  if (order.status === 'failed') {
    return { label: '下单失败', detail: orderReasonText(order.reason), className: 'bg-rose-100 text-rose-700' }
  }
  return { label: 'Skipped', detail: orderReasonText(order.reason), className: 'bg-amber-100 text-amber-700' }
}

function tradeConfirmationBadge(confirmation?: FlashTradeConfirmation | null, signalWindowLabel?: string | null) {
  if (!confirmation) {
    return { label: '成交未记录', detail: '旧信号或确认尚未创建', className: 'bg-gray-100 text-gray-500' }
  }
  const timing = confirmationTiming(confirmation)
  if (timing.orderConfirmed) {
    const labelPrefix = signalWindowLabel ?? '有效成交确认'
    return { label: labelPrefix, detail: `命中窗口 ${labelPrefix}；信号前 20s 至信号后 20s 内有 NO BUY 确认`, className: 'bg-emerald-100 text-emerald-700' }
  }
  if (confirmation.status === 'confirmed') {
    return { label: '有效成交确认', detail: '前后 20s 内有 NO BUY 确认', className: 'bg-emerald-100 text-emerald-700' }
  }
  if (confirmation.status === 'pending') {
    return { label: '确认待完成', detail: '后 20s 窗口尚未写完', className: 'bg-gray-100 text-gray-500' }
  }
  return { label: '未确认', detail: '前后 20s 内未找到 NO BUY 确认', className: 'bg-amber-100 text-amber-700' }
}

function useCityTimeClocks(cityList: City[]) {
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>({})
  const [currentDates, setCurrentDates] = useState<Record<number, string>>({})
  const [todayUrlDate, setTodayUrlDate] = useState<string>('')

  useEffect(() => {
    setTodayUrlDate(getFormattedDateForUrl())

    const updateTimes = () => {
      const times: Record<number, string> = {}
      const dates: Record<number, string> = {}

      cityList.forEach((city) => {
        times[city.id] = formatLocalTime(city.timezone)
        dates[city.id] = formatLocalDate(city.timezone)
      })

      setCurrentTimes(times)
      setCurrentDates(dates)
    }

    updateTimes()
    const interval = setInterval(updateTimes, 1000)
    return () => clearInterval(interval)
  }, [cityList])

  return { currentDates, currentTimes, todayUrlDate }
}

function SummaryCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 break-words text-sm font-semibold text-gray-900">{value}</div>
    </div>
  )
}

function ConfirmationTradeTable({
  trades,
  emptyText = '无成交',
}: {
  trades: FlashTradeConfirmationTrade[]
  emptyText?: string
}) {
  if (!trades.length) {
    return <div className="rounded-lg bg-gray-50 px-3 py-4 text-center text-xs text-gray-400">{emptyText}</div>
  }
  return (
    <div className="max-h-56 overflow-auto rounded-lg border border-gray-100">
      <table className="w-full min-w-[560px] text-left text-xs">
        <thead className="sticky top-0 bg-gray-50 text-gray-500">
          <tr>
            <th className="px-3 py-2 font-medium">时间</th>
            <th className="px-3 py-2 font-medium">token</th>
            <th className="px-3 py-2 font-medium">方向</th>
            <th className="px-3 py-2 font-medium">价格</th>
            <th className="px-3 py-2 font-medium">份额</th>
            <th className="px-3 py-2 font-medium">金额</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((trade, index) => (
            <tr key={`${trade.assetId}:${trade.tradeTimestamp}:${index}`} className="border-t border-gray-100 text-gray-700">
              <td className="px-3 py-2">{formatClockMs(trade.tradeTimestamp)}</td>
              <td className="px-3 py-2 font-semibold">{trade.tokenSide}</td>
              <td className="px-3 py-2">{trade.tradeSide} {trade.tokenSide}</td>
              <td className="px-3 py-2 font-semibold">{formatPrice(trade.price)}</td>
              <td className="px-3 py-2">{formatShares(trade.size)}</td>
              <td className="px-3 py-2">{formatUsd(trade.notional)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function FlashTradeConfirmationPanel({
  confirmation,
  confirmationTargetLabel = 'NO bid',
}: {
  confirmation?: FlashTradeConfirmation | null
  confirmationTargetLabel?: 'NO bid' | 'NO mid'
}) {
  const badge = tradeConfirmationBadge(confirmation)
  const timing = confirmationTiming(confirmation)
  const preWindow = parseConfirmationWindow(confirmation?.pre_window_json)
  const postWindow = parseConfirmationWindow(confirmation?.post_window_json)
  const matchedTrades = parseConfirmationMatches(confirmation?.matched_trades_json)

  return (
    <div className="mt-5 rounded-lg border border-gray-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-gray-900">成交确认观察</div>
          <div className="mt-1 text-xs text-gray-500">保存信号前 20s 和后 20s 的全量 trade event；实盘下单需要先有有效成交确认。</div>
        </div>
        <span className={`rounded-md px-2 py-1 text-xs font-semibold ${badge.className}`}>{badge.label}</span>
      </div>
      {confirmation ? (
        <>
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <SummaryCell label={`确认基准 ${confirmationTargetLabel}`} value={formatPrice(confirmation.target_no_price)} />
            <SummaryCell label="NO BUY 下限" value={`>= ${formatPrice((confirmation.target_no_price ?? 0) - confirmation.price_band)}`} />
            <SummaryCell label="单笔金额 / 容忍" value={`${formatUsd(confirmation.min_notional)} / ${formatMagnitude(confirmation.price_band)}`} />
            <SummaryCell label="20s内确认" value={timing.orderConfirmed ? '通过' : '未确认'} />
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            <SummaryCell
              label="前 20s"
              value={`${preWindow?.tradeCount ?? 0} 笔 / ${formatUsd(preWindow?.notional ?? 0)}`}
            />
            <SummaryCell
              label="后 20s"
              value={postWindow ? `${postWindow.tradeCount} 笔 / ${formatUsd(postWindow.notional)}` : '等待记录'}
            />
          </div>
          <div className="mt-3">
            <div className="mb-2 text-xs font-semibold text-gray-700">命中成交：只统计目标 NO 的 BUY，单笔不少于 {formatUsd(confirmation.min_notional)}，价格不低于触发 {confirmationTargetLabel} 下方容忍值</div>
            <ConfirmationTradeTable trades={matchedTrades} emptyText="无命中成交" />
          </div>
          <div className="mt-4 grid gap-3 xl:grid-cols-2">
            <div>
              <div className="mb-2 text-xs font-semibold text-gray-700">
                前 20s 全量成交
                <span className="ml-2 font-normal text-gray-400">
                  {preWindow ? `${formatClockMs(preWindow.from)} - ${formatClockMs(preWindow.to)}` : '--'}
                </span>
              </div>
              <ConfirmationTradeTable trades={preWindow?.trades ?? []} />
            </div>
            <div>
              <div className="mb-2 text-xs font-semibold text-gray-700">
                后 20s 全量成交
                <span className="ml-2 font-normal text-gray-400">
                  {postWindow ? `${formatClockMs(postWindow.from)} - ${formatClockMs(postWindow.to)}` : '等待写入'}
                </span>
              </div>
              <ConfirmationTradeTable trades={postWindow?.trades ?? []} emptyText={postWindow ? '无成交' : '等待后 20s 写入'} />
            </div>
          </div>
        </>
      ) : (
        <div className="mt-3 rounded-lg bg-gray-50 px-3 py-4 text-center text-xs text-gray-500">新产生的闪崩信号会在这里显示前后 20s 成交确认。</div>
      )}
    </div>
  )
}

export default function WeatherShadowFlashCrashPage() {
  const [status, setStatus] = useState<ShadowStatusResponse['status'] | null>(null)
  const [signals, setSignals] = useState<ShadowSignal[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<SignalDetailResponse | null>(null)
  const [listOrders, setListOrders] = useState<Record<number, ShadowOrder>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { cities: cityTimeList } = useWeatherCities()
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks(cityTimeList)

  const selectedSignal = detail?.signal ?? signals.find((signal) => signal.id === selectedId) ?? null
  const reasons = useMemo(() => (selectedSignal ? parseReasons(selectedSignal.reasons_json) : []), [selectedSignal])
  const flash = useMemo(() => parseFlashCrashReason(reasons), [reasons])
  const flashStrategy = useMemo(() => reasonValue(reasons, 'flash_strategy'), [reasons])
  const flashAskDrop = useMemo(() => parseFlashCrashAskDropReason(reasons), [reasons])
  const flashNoBidRise = useMemo(() => parseFlashCrashNoBidRiseReason(reasons), [reasons])
  const flashNoAskRise = useMemo(() => parseFlashCrashNoAskRiseReason(reasons), [reasons])
  const flashNoMidRise = useMemo(() => parseFlashCrashNoMidRiseReason(reasons), [reasons])
  const flashNoSpread = useMemo(() => {
    const value = reasonValue(reasons, 'flash_no_spread')
    if (value == null || value === 'na') return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }, [reasons])
  const bidAskDropThreshold = reasonNumber(reasons, 'flash_bid_ask_amount_min_drop_threshold', 0.15)
  const noBidRiseThreshold = reasonNumber(reasons, 'flash_no_bid_rise_threshold', 0.1)
  const noAskRiseThreshold = reasonNumber(reasons, 'flash_no_ask_rise_threshold', 0.1)
  const noMidRiseThreshold = reasonNumber(reasons, 'flash_no_mid_rise_threshold', 0.15)
  const fastNoMidRiseThreshold = reasonNumber(reasons, 'flash_fast_no_mid_rise_threshold', 0.4)
  const bidAskDropThresholdText = formatMagnitude(bidAskDropThreshold)
  const noBidRiseThresholdText = formatMagnitude(noBidRiseThreshold)
  const noAskRiseThresholdText = formatMagnitude(noAskRiseThreshold)
  const noMidRiseThresholdText = formatMagnitude(noMidRiseThreshold)
  const fastNoMidRiseThresholdText = formatMagnitude(fastNoMidRiseThreshold)
  const isNoBidAskRiseStrategy = flashStrategy === 'no_bid_ask_rise'
  const isFast30NoMidRiseStrategy = flashStrategy === 'no_mid_fast_rise_30'
  const isFastNoMidRiseStrategy = flashStrategy === 'no_mid_fast_rise' || isFast30NoMidRiseStrategy
  const isFastReverseYes30Strategy = flashStrategy === 'no_mid_fast_reverse_yes_30'
  const isFastReverseYesStrategy = flashStrategy === 'no_mid_fast_reverse_yes_40' || isFastReverseYes30Strategy
  const isFastMidStrategy = isFastNoMidRiseStrategy || isFastReverseYesStrategy
  const citySignalWindowMode = reasonValue(reasons, 'city_signal_window')
  const citySignalAirportCode = reasonValue(reasons, 'city_signal_airport_code')
  const citySignalWindowTemplate = reasonValue(reasons, 'city_signal_window_template')
  const citySignalWindowLabel = reasonValue(reasons, 'city_signal_window_label')
  const citySignalReportMinutes = reportMinutesText(reasonValue(reasons, 'city_signal_report_minutes'))
  const citySignalWindowText =
    citySignalWindowMode === 'live'
      ? [
          citySignalAirportCode && citySignalAirportCode !== 'na' ? citySignalAirportCode : null,
          citySignalReportMinutes ? `UTC ${citySignalReportMinutes}` : citySignalWindowLabel,
          citySignalWindowTemplate,
        ]
          .filter(Boolean)
          .join(' · ')
      : null
  const selectedWindow = useMemo(() => parseFlashSignalWindow(reasons, flashStrategy), [reasons, flashStrategy])
  const isRealOrderDisabledWindow = flashStrategy === 'no_bid_ask_rise' || flashStrategy === 'bid_ask_amount_drop'
  const isRestingLimitWindow =
    isFastMidStrategy && selectedWindow.windowSeconds === 3
  const isLowestLine = useMemo(() => reasonValue(reasons, 'flash_is_lowest_line') === 'true', [reasons])
  const lineIndex = useMemo(() => reasonValue(reasons, 'flash_line_index'), [reasons])
  const lineCount = useMemo(() => reasonValue(reasons, 'flash_line_count'), [reasons])
  const effectiveLowestLineIndex = useMemo(() => reasonValue(reasons, 'flash_effective_lowest_line_index'), [reasons])
  const effectiveLowestLineLabel = useMemo(() => reasonValue(reasons, 'flash_effective_lowest_line_label'), [reasons])
  const effectiveLowestMaxNoAsk = useMemo(() => reasonValue(reasons, 'flash_effective_lowest_max_no_ask'), [reasons])
  const nextLineLabel = useMemo(() => reasonValue(reasons, 'flash_next_line_label'), [reasons])
  const nextNoBid = useMemo(() => reasonValue(reasons, 'flash_next_no_bid'), [reasons])
  const selectedSnapshot = useMemo(() => (selectedSignal ? parseSnapshot(selectedSignal.snapshot_json) : {}), [selectedSignal])
  const flashFastMidEvidence = useMemo(() => parseFlashFastMidEvidence(selectedSnapshot), [selectedSnapshot])
  const selectedMarketSnapshotLines = useMemo(() => marketSnapshotLines(selectedSnapshot), [selectedSnapshot])
  const selectedLookbackMarketSnapshotLines = useMemo(() => marketSnapshotLines(selectedSnapshot, 'lookbackMarketSnapshot'), [selectedSnapshot])
  const selectedOrder = detail?.orders?.[0] ?? null
  const reverseYesOrderLegs = detail?.reverseYesOrderLegs ?? []
  const reverseYesEntryLegs = reverseYesOrderLegs.filter((leg) => leg.leg === 'entry_buy')
  const reverseYesExitLegs = reverseYesOrderLegs.filter((leg) => leg.leg === 'exit_sell')
  const reverseYesBid = reasonNumber(reasons, 'flash_yes_bid', 0) || null
  const reverseYesEntryLimit = reverseYesBid != null && reverseYesBid <= 0.25 ? Math.min(reverseYesBid + 0.05, 0.3) : null
  const selectedTradeConfirmation = detail?.tradeConfirmation ?? selectedSignal?.flash_trade_confirmation ?? null
  const selectedCorrectionBadge = selectedSignal ? orderRecordBadge(selectedOrder) : null
  const selectedTradeConfirmationBadge = tradeConfirmationBadge(selectedTradeConfirmation, selectedWindow.windowLabel)
  const followup30 = detail?.followups?.find((item) => item.seconds_after === 30)
  const followup120 = detail?.followups?.find((item) => item.seconds_after === 120)
  const focusYesDropLabel = `${formatMagnitude(flash?.fall)} ${typeof flash?.ratio === 'number' ? `${Math.round(flash.ratio * 100)}%` : '--'}｜${formatMagnitude(flashAskDrop?.fall)} ${typeof flashAskDrop?.ratio === 'number' ? `${Math.round(flashAskDrop.ratio * 100)}%` : '--'}`
  const focusNoRiseLabel = `${formatMagnitude(flashNoBidRise?.rise)} | ${formatMagnitude(flashNoAskRise?.rise)} | ${formatMagnitude(flashNoMidRise?.rise)}`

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
    loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (selectedId) loadDetail(selectedId)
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
  const [volatileDialogOpen, setVolatileDialogOpen] = useState(false)
  const [cityTimeDialogOpen, setCityTimeDialogOpen] = useState(false)
  const volatileBlocked = runtime?.flashCrashVolatileBlocked ?? []
  const volatileBlockedCount = runtime?.flashCrashVolatileBlockedCount ?? volatileBlocked.length
  const cityTimeUrlDate = todayUrlDate || getFormattedDateForUrl()

  return (
    <PCLayout>
      <div className="mx-auto max-w-7xl px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-gray-950">Flash Crash</h1>
            <button
              type="button"
              onClick={() => setCityTimeDialogOpen(true)}
              className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              城市时间
            </button>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-md bg-gray-100 px-2 py-1 text-gray-500">Worker <strong className="ml-1 text-gray-900">{workerHealthy ? '运行中' : status?.enabled ? 'WS 延迟' : '未运行'}</strong></span>
              <span className="rounded-md bg-gray-100 px-2 py-1 text-gray-500">WS <strong className="ml-1 text-gray-900">{wsStale ? 'stale' : runtime?.wsStatus ?? '--'} / {formatAge(runtime?.lastWsMessageAt)}</strong></span>
              <span className="rounded-md bg-gray-100 px-2 py-1 text-gray-500">市场 <strong className="ml-1 text-gray-900">{runtime?.discoveredGroupCount ?? 0}/{runtime?.discoveredCityCount ?? 0}，assets {runtime?.subscribedAssetCount ?? 0}</strong></span>
              <button
                type="button"
                onClick={() => setVolatileDialogOpen(true)}
                className="rounded-md bg-amber-100 px-2 py-1 text-amber-700 hover:bg-amber-200"
              >
                盘口异动 <strong className="ml-1 text-amber-900">{volatileBlockedCount}</strong>
              </button>
            </div>
          </div>
          <button
            onClick={() => {
              void loadOverview()
              if (selectedId) void loadDetail(selectedId)
            }}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>

        {error ? <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

        {status?.lastError ? <div className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{status.lastError}</div> : null}

        <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
          <section className="order-2 rounded-lg border border-gray-200 bg-white lg:order-1">
            <div className="border-b border-gray-200 px-3 py-2.5 text-sm font-semibold text-gray-900">闪崩列表</div>
            <div className="max-h-[420px] overflow-auto lg:max-h-[720px]">
              {signals.length ? (
                signals.map((signal) => {
                  const itemReasons = parseReasons(signal.reasons_json)
                  const itemFlash = parseFlashCrashReason(itemReasons)
                  const itemStrategy = reasonValue(itemReasons, 'flash_strategy')
                  const itemWindow = parseFlashSignalWindow(itemReasons, itemStrategy)
                  const itemOrder = listOrders[signal.id] ?? (signal.id === selectedId ? selectedOrder : null)
                  const itemCorrectionBadge = orderRecordBadge(itemOrder)
                  const itemTradeConfirmationBadge = tradeConfirmationBadge(signal.flash_trade_confirmation, itemWindow.windowLabel)
                  const itemPolymarketHref = polymarketEventHref(signal.event_slug)
                  return (
                    <div
                      key={signal.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedId(signal.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setSelectedId(signal.id)
                        }
                      }}
                      className={`block w-full border-b border-gray-100 px-3 py-2.5 text-left hover:bg-gray-50 ${selectedId === signal.id ? 'bg-rose-50' : 'bg-white'}`}
                    >
                      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                        <div className="flex min-w-0 items-center justify-between gap-2 sm:block">
                          {itemPolymarketHref ? (
                            <a
                              href={itemPolymarketHref}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(event) => event.stopPropagation()}
                              className="inline-flex max-w-full items-center gap-1 truncate text-sm font-semibold text-gray-900 hover:text-rose-700"
                            >
                              <span className="truncate">{signal.city_name}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 text-gray-400" />
                            </a>
                          ) : (
                            <span className="truncate text-sm font-semibold text-gray-900">{signal.city_name}</span>
                          )}
                          <span className="shrink-0 text-xs text-gray-400 sm:hidden">{formatTime(signal.triggered_at)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:justify-end">
                          <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${flashListStrategyBadgeClass(itemStrategy)}`}>{flashStrategyLabel(itemStrategy)}</span>
                          <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${itemTradeConfirmationBadge.className}`}>{itemTradeConfirmationBadge.label}</span>
                          <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${itemCorrectionBadge.className}`}>{itemCorrectionBadge.label}</span>
                        </div>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-400">
                        <span className="hidden sm:inline">{formatTime(signal.triggered_at)}</span>
                        <span>当前桶 {signal.old_line_label}</span>
                        <span>窗口 {itemWindow.windowLabel ?? itemFlash?.windowLabel ?? '--'}</span>
                      </div>
                      <div className="mt-1 truncate text-xs text-gray-400">{itemCorrectionBadge.detail}</div>
                    </div>
                  )
                })
              ) : (
                <div className="px-4 py-10 text-center text-sm text-gray-500">暂无闪崩信号</div>
              )}
            </div>
          </section>

          <section className="order-1 rounded-lg border border-gray-200 bg-white lg:order-2">
            {selectedSignal ? (
              <div className="p-3 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-lg font-semibold text-gray-950">{selectedSignal.city_name}</div>
                      <span className={`rounded-md px-2 py-1 text-xs font-semibold ${flashStrategyBadgeClass(flashStrategy)}`}>{flashStrategyLabel(flashStrategy)}</span>
                      {citySignalWindowText ? (
                        <span className="rounded-md bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-700">{citySignalWindowText}</span>
                      ) : null}
                      {selectedCorrectionBadge ? (
                        <span className={`rounded-md px-2 py-1 text-xs font-semibold ${selectedCorrectionBadge.className}`}>{selectedCorrectionBadge.label}</span>
                      ) : null}
                      <span className={`rounded-md px-2 py-1 text-xs font-semibold ${selectedTradeConfirmationBadge.className}`}>{selectedTradeConfirmationBadge.label}</span>
                      {polymarketEventHref(selectedSignal.event_slug) ? (
                        <a
                          href={polymarketEventHref(selectedSignal.event_slug) ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                          aria-label={`打开 ${selectedSignal.city_name} Polymarket`}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                </div>

                {isFastMidStrategy && flashFastMidEvidence ? (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/40 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-sm font-semibold text-gray-900">极速证据</div>
                          <span className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-xs font-semibold text-gray-600">rolling 3s</span>
                        </div>
                        <div className="mt-1 text-xs text-gray-500">真实 rolling 采样点，用于极速信号判定与入场价格校验。</div>
                      </div>
                      <div className="flex items-baseline gap-2 pt-0.5 text-right">
                        <span className="text-xs font-medium text-gray-500">目标桶</span>
                        <span className="text-2xl font-semibold tabular-nums tracking-normal text-slate-800">{selectedSignal.old_line_label}</span>
                      </div>
                    </div>

                    <div className="mt-3 rounded-md border border-rose-100 bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-800">
                      <span className="font-semibold">策略标准：</span>
                      {isFastReverseYesStrategy
                        ? `${isFastReverseYes30Strategy ? 'NO Mid反向YES30' : 'NO Mid反向YES40'} 在 rolling 3s 内从任意低点到后续高点，NO mid 上涨 >= ${fastNoMidRiseThresholdText}；触发仅要求当前桶为有效最低档。YES best bid 必须 <= 25c；入场使用 GTD BUY YES，限价为 YES bid + 5c，最高 30c，固定 5 shares，60s 后撤销未成交部分。`
                        : `${isFast30NoMidRiseStrategy ? 'NO Mid极速30' : 'NO Mid极速40'} 在 rolling 3s 内从任意低点到后续高点，NO mid 上涨 >= ${fastNoMidRiseThresholdText}；触发仅要求当前桶为有效最低档。下单前需在信号前后各 20s 内，确认目标 NO 有单笔至少 $2 的 BUY，且成交价 >= 触发时 GTD mid 挂单价 - 10c。不检查 NO bid 涨幅、NO spread、NO ask 上限或下一桶 NO bid，确认后使用 GTD mid 挂单。`}
                    </div>

                    <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
                      <div className="grid gap-2 md:hidden">
                        <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-xs font-semibold uppercase text-gray-500">low</div>
                            <div className="text-xs text-gray-500">{formatTime(flashFastMidEvidence.fromAt)}</div>
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                            <div>
                              <div className="text-xs text-gray-500">NO bid/ask</div>
                              <div className="mt-0.5 font-semibold text-gray-900">{formatPrice(flashFastMidEvidence.fromBid)} / {formatPrice(flashFastMidEvidence.fromAsk)}</div>
                            </div>
                            <div>
                              <div className="text-xs text-gray-500">NO mid</div>
                              <div className="mt-0.5 font-semibold text-gray-900">{formatPrice(flashFastMidEvidence.from)}</div>
                            </div>
                          </div>
                        </div>
                        <div className="rounded-lg border border-rose-100 bg-white px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-xs font-semibold uppercase text-rose-600">high</div>
                            <div className="text-xs text-gray-500">{formatTime(flashFastMidEvidence.nowAt)}</div>
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                            <div>
                              <div className="text-xs text-gray-500">NO bid/ask</div>
                              <div className="mt-0.5 font-semibold text-gray-900">{formatPrice(flashFastMidEvidence.nowBid)} / {formatPrice(flashFastMidEvidence.nowAsk)}</div>
                            </div>
                            <div>
                              <div className="text-xs text-gray-500">NO mid</div>
                              <div className="mt-0.5 font-semibold text-rose-700">{formatPrice(flashFastMidEvidence.now)}</div>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="hidden overflow-x-auto rounded-lg border border-gray-200 bg-white md:block">
                        <div className="min-w-[620px]">
                          <div className="grid grid-cols-[92px_1fr_1fr_1fr] border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-500">
                            <div>样本</div>
                            <div>时间</div>
                            <div>NO bid/ask</div>
                            <div>NO mid</div>
                          </div>
                          <div className="grid grid-cols-[92px_1fr_1fr_1fr] items-center px-3 py-3 text-sm">
                            <div className="font-semibold text-gray-700">low</div>
                            <div className="text-gray-900">{formatTime(flashFastMidEvidence.fromAt)}</div>
                            <div className="font-semibold text-gray-900">{formatPrice(flashFastMidEvidence.fromBid)} / {formatPrice(flashFastMidEvidence.fromAsk)}</div>
                            <div className="font-semibold text-gray-900">{formatPrice(flashFastMidEvidence.from)}</div>
                          </div>
                          <div className="grid grid-cols-[92px_1fr_1fr_1fr] items-center border-t border-gray-100 px-3 py-3 text-sm">
                            <div className="font-semibold text-rose-700">high</div>
                            <div className="text-gray-900">{formatTime(flashFastMidEvidence.nowAt)}</div>
                            <div className="font-semibold text-gray-900">{formatPrice(flashFastMidEvidence.nowBid)} / {formatPrice(flashFastMidEvidence.nowAsk)}</div>
                            <div className="font-semibold text-rose-700">{formatPrice(flashFastMidEvidence.now)}</div>
                          </div>
                        </div>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-1">
                        <div className="rounded-lg border border-rose-100 bg-white px-3 py-2">
                          <div className="text-xs text-gray-500">mid 涨幅</div>
                          <div className="mt-1 text-base font-semibold text-rose-700">{formatPrice(flashFastMidEvidence.from)} {'->'} {formatPrice(flashFastMidEvidence.now)}，{formatSigned(flashFastMidEvidence.rise)}</div>
                        </div>
                        <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                          <div className="text-xs text-gray-500">盘口分解</div>
                          <div className="mt-1 text-sm font-semibold text-gray-900">bid {formatSigned(flashFastMidEvidence.bidRise)} / ask {formatSigned(flashFastMidEvidence.askRise)}</div>
                        </div>
                        <div className="rounded-lg border border-gray-200 bg-white px-3 py-2">
                          <div className="text-xs text-gray-500">采样间隔</div>
                          <div className="mt-1 text-sm font-semibold text-gray-900">{flashFastMidEvidence.elapsedMs == null ? '--' : `${Math.max(0, Math.round(flashFastMidEvidence.elapsedMs))}ms`}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

                {selectedLookbackMarketSnapshotLines.length ? (
                  <div className="mt-4 rounded-lg border border-gray-200 p-3">
                    <div className="text-sm font-semibold text-gray-900">窗口起点全档位快照（{selectedWindow.windowLabel ?? '--'} 前）</div>
                    <div className="mt-1 text-xs text-gray-500">
                      触发时间：{formatTime(selectedSignal.triggered_at)}
                    </div>
                    <MarketSnapshotTable
                      lines={selectedLookbackMarketSnapshotLines}
                    />
                  </div>
                ) : (
                  <SnapshotMissingNotice flash={flash} windowLabel={selectedWindow.windowLabel} />
                )}

                {selectedMarketSnapshotLines.length ? (
                  <div className="mt-4 rounded-lg border border-gray-200 p-3">
                    <div className="text-sm font-semibold text-gray-900">触发时全档位快照</div>
                    <div className="mt-1 text-xs text-gray-500">{selectedSignal.event_title || selectedSignal.event_slug}</div>
                    <MarketSnapshotTable
                      lines={selectedMarketSnapshotLines}
                      focusYesDropLabel={isNoBidAskRiseStrategy || isFastMidStrategy ? null : focusYesDropLabel}
                      focusNoRiseLabel={isNoBidAskRiseStrategy || isFastMidStrategy ? focusNoRiseLabel : null}
                    />
                  </div>
                ) : null}

                {!isFastReverseYesStrategy ? (
                  <FlashTradeConfirmationPanel
                    confirmation={selectedTradeConfirmation}
                    confirmationTargetLabel={isFastNoMidRiseStrategy ? 'NO mid' : 'NO bid'}
                  />
                ) : null}

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-gray-900">触发摘要</div>
                    <div className="rounded-md bg-rose-100 px-2 py-1 text-xs font-semibold text-rose-700">命中窗口 {selectedWindow.windowLabel ?? '--'}</div>
                  </div>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    <SummaryCell label="触发时间" value={formatTime(selectedSignal.triggered_at)} />
                    <SummaryCell label="当前温度桶" value={selectedSignal.old_line_label} />
                    <SummaryCell label="买入目标" value={isFastReverseYesStrategy ? `当前 YES bid ${formatPrice(reverseYesBid)}` : `当前 NO @ ${formatPrice(selectedSignal.simulated_entry_price)}`} />
                    <SummaryCell label="当前盘口" value={`YES ${formatPrice(selectedSignal.old_yes_now)} / NO ${formatPrice(selectedSignal.old_no_now)}`} />
                    {isFastMidStrategy ? (
                      <SummaryCell label="NO mid 3s 极速上涨" value={`${formatPrice(flashFastMidEvidence?.from ?? flashNoMidRise?.from)} -> ${formatPrice(flashFastMidEvidence?.now ?? flashNoMidRise?.now)}，${formatSigned(flashFastMidEvidence?.rise ?? flashNoMidRise?.rise)}`} />
                    ) : isNoBidAskRiseStrategy ? (
                      <>
                        <SummaryCell label={`NO bid ${flashNoBidRise?.windowLabel ?? '--'} 共涨`} value={`${formatPrice(flashNoBidRise?.from)} -> ${formatPrice(flashNoBidRise?.now)}，${formatSigned(flashNoBidRise?.rise)}`} />
                        <SummaryCell label={`NO ask ${flashNoAskRise?.windowLabel ?? '--'} 共涨`} value={`${formatPrice(flashNoAskRise?.from)} -> ${formatPrice(flashNoAskRise?.now)}，${formatSigned(flashNoAskRise?.rise)}`} />
                        <SummaryCell label="NO mid 上涨" value={`${formatPrice(flashNoMidRise?.from)} -> ${formatPrice(flashNoMidRise?.now)}，${formatSigned(flashNoMidRise?.rise)}`} />
                      </>
                    ) : (
                      <>
                        <SummaryCell label={`YES ${flash?.windowLabel ?? '--'} 前`} value={formatPrice(flash?.from)} />
                        <SummaryCell label="YES bid 跌幅" value={`${formatMagnitude(flash?.fall)} / ${typeof flash?.ratio === 'number' ? `${Math.round(flash.ratio * 100)}%` : '--'}`} />
                        <SummaryCell label="YES ask 跌幅" value={`${formatMagnitude(flashAskDrop?.fall)} / ${typeof flashAskDrop?.ratio === 'number' ? `${Math.round(flashAskDrop.ratio * 100)}%` : '--'}`} />
                        <SummaryCell label="NO bid 上涨" value={`${formatPrice(flashNoBidRise?.from)} -> ${formatPrice(flashNoBidRise?.now)}，${formatSigned(flashNoBidRise?.rise)}`} />
                      </>
                    )}
                    <SummaryCell label="后续表现" value={`30s ${formatSigned(followup30?.paper_pnl)} / 120s ${formatSigned(followup120?.paper_pnl)}`} />
                  </div>
                </div>

                {isFastReverseYesStrategy ? (
                  <div className="mt-5 rounded-lg border border-violet-100 bg-violet-50/30 p-4">
                    <div className="text-sm font-semibold text-gray-900">反向 YES 执行摘要</div>
                    <div className="mt-3 grid gap-2 md:grid-cols-3">
                      <SummaryCell label="YES bid（触发时）" value={formatPrice(reverseYesBid)} />
                      <SummaryCell label="入场限价" value={reverseYesEntryLimit != null ? `bid + 5c = ${formatPrice(reverseYesEntryLimit)}` : '高于 25c 门槛，不提交'} />
                      <SummaryCell label="本次执行评估" value={selectedOrder ? '1 次' : '0 次'} />
                      <SummaryCell label="交易所买单" value={`${reverseYesEntryLegs.length} 笔`} />
                      <SummaryCell label="交易所卖单" value={`${reverseYesExitLegs.length} 笔`} />
                      <SummaryCell label="本次结果" value={selectedOrder ? orderReasonText(selectedOrder.reason) : '等待订单记录'} />
                    </div>
                  </div>
                ) : null}

                {isFastReverseYesStrategy ? (
                  <div className="mt-5 rounded-lg border border-violet-100 bg-violet-50/30 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-gray-900">反向 YES 订单生命周期</div>
                      <div className="text-xs text-gray-500">买单成交后撤余量，再按成交均价的 180%（最高 90c）挂 GTD SELL YES</div>
                    </div>
                    {reverseYesOrderLegs.length ? (
                      <div className="mt-3 overflow-x-auto rounded-lg border border-violet-100 bg-white">
                        <table className="min-w-[720px] w-full text-left text-xs">
                          <thead className="bg-violet-50/70 text-gray-500">
                            <tr>
                              <th className="px-3 py-2 font-medium">阶段</th>
                              <th className="px-3 py-2 font-medium">订单</th>
                              <th className="px-3 py-2 font-medium">限价</th>
                              <th className="px-3 py-2 font-medium">请求 / 成交</th>
                              <th className="px-3 py-2 font-medium">成交均价</th>
                              <th className="px-3 py-2 font-medium">状态</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 text-gray-700">
                            {reverseYesOrderLegs.map((leg) => (
                              <tr key={leg.id}>
                                <td className="px-3 py-2 font-semibold text-gray-900">{leg.leg === 'entry_buy' ? 'GTD BUY YES' : 'GTD SELL YES'}</td>
                                <td className="max-w-[180px] truncate px-3 py-2 font-mono text-[11px] text-gray-500" title={leg.exchange_order_id ?? undefined}>{leg.exchange_order_id ?? '等待交易所返回'}</td>
                                <td className="px-3 py-2 font-semibold">{formatPrice(leg.limit_price)}</td>
                                <td className="px-3 py-2">{leg.requested_shares.toFixed(2)} / {leg.filled_shares.toFixed(2)} shares</td>
                                <td className="px-3 py-2">{formatPrice(leg.average_fill_price)}</td>
                                <td className="px-3 py-2"><span className="rounded bg-gray-100 px-2 py-1 font-medium text-gray-700">{leg.status}</span>{leg.error ? <div className="mt-1 max-w-[180px] truncate text-rose-700" title={leg.error}>错误：{leg.error}</div> : null}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-lg border border-dashed border-violet-200 bg-white px-3 py-4 text-center text-xs text-gray-500">
                        {selectedOrder ? `本次未提交反向 YES 买单：${orderReasonText(selectedOrder.reason)}` : '尚未生成反向 YES 执行记录。'}
                      </div>
                    )}
                  </div>
                ) : null}

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="text-sm font-semibold text-gray-900">{isFastReverseYesStrategy ? '反向 YES 下单条件' : '下单前纠正'}</div>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    <SummaryCell
                      label="NO bid 实盘门槛"
                      value={
                        isFastReverseYesStrategy
                          ? '不适用：反向 YES 不检查 NO bid'
                          : isFastMidStrategy || flashStrategy === 'bid_ask_amount_drop'
                            ? `已放开，当前 ${formatPrice(selectedSignal.old_no_now)}`
                            : (selectedSignal.old_no_now ?? 0) >= 0.5
                              ? `${formatPrice(selectedSignal.old_no_now)}，通过`
                              : `${formatPrice(selectedSignal.old_no_now)}，仅模拟`
                      }
                    />
                    <SummaryCell
                      label={isFastReverseYesStrategy ? 'NO mid 反向信号' : isFastMidStrategy ? 'NO mid 极速上涨' : isNoBidAskRiseStrategy ? 'NO bid/ask/mid 共涨' : 'NO bid 上涨确认'}
                      value={
                        isFastMidStrategy
                          ? `${formatPrice(flashFastMidEvidence?.from ?? flashNoMidRise?.from)} -> ${formatPrice(flashFastMidEvidence?.now ?? flashNoMidRise?.now)}，${formatSigned(flashFastMidEvidence?.rise ?? flashNoMidRise?.rise)}`
                          : isNoBidAskRiseStrategy
                          ? `bid ${formatSigned(flashNoBidRise?.rise)} / ask ${formatSigned(flashNoAskRise?.rise)} / mid ${formatSigned(flashNoMidRise?.rise)}`
                          : flashStrategy === 'bid_ask_amount_drop'
                          ? `已放开，${formatPrice(flashNoBidRise?.from)} -> ${formatPrice(flashNoBidRise?.now)}，${formatSigned(flashNoBidRise?.rise)}`
                          : `${formatPrice(flashNoBidRise?.from)} -> ${formatPrice(flashNoBidRise?.now)}，涨 ${formatSigned(flashNoBidRise?.rise)}，${typeof flashNoBidRise?.rise === 'number' && flashNoBidRise.rise > 0.05 ? '通过' : '仅模拟'}`
                      }
                    />
                    <SummaryCell
                      label="NO spread 实盘上限"
                      value={isFastReverseYesStrategy ? '不适用：反向 YES 不检查 NO spread' : isFastMidStrategy ? '极速策略不检查' : `${formatPrice(flashNoSpread)} / 18c，${flashNoSpread != null && flashNoSpread <= 0.18 ? '通过' : '仅模拟'}`}
                    />
                    <SummaryCell
                      label={isFastReverseYesStrategy ? 'YES 入场限价' : 'NO ask 实盘上限'}
                      value={isFastReverseYesStrategy ? `当前 YES bid ${formatPrice(reverseYesBid)}；${reverseYesEntryLimit != null ? `可挂 ${formatPrice(reverseYesEntryLimit)}` : '高于 25c 门槛，不提交'}` : isFastNoMidRiseStrategy ? '极速策略不检查' : `${formatPrice(selectedSignal.simulated_entry_price)} / 96c，${(selectedSignal.simulated_entry_price ?? Infinity) <= 0.96 ? '通过' : '仅模拟'}`}
                    />
                    <SummaryCell
                      label={isFastReverseYesStrategy ? '额外下单前纠正' : '20s内有效确认'}
                      value={isFastReverseYesStrategy ? '暂无：不检查成交确认、NO bid、NO spread、下一桶或 NO ask 上限' : confirmationTiming(selectedTradeConfirmation).orderConfirmed ? '通过，可实盘' : selectedTradeConfirmation ? `${tradeConfirmationBadge(selectedTradeConfirmation, selectedWindow.windowLabel).label}，仅模拟` : '未记录，仅模拟'}
                    />
                    <SummaryCell label="下单方式" value={isRealOrderDisabledWindow ? '仅模拟，不下单' : isFastReverseYesStrategy ? 'GTD BUY YES：5 shares / bid + 5c / bid <= 25c / 最高 30c / 60s 撤单' : isRestingLimitWindow ? 'GTD 挂单：5 shares / mid / 60s 撤单' : 'FAK/FOK 扫单'} />
                    <SummaryCell
                      label="窗口实盘限制"
                      value={
                        isRealOrderDisabledWindow
                          ? `${selectedWindow.windowLabel ?? '--'} 仅模拟`
                          : citySignalWindowMode === 'live'
                          ? `城市报时窗口内：${citySignalWindowText ?? citySignalWindowLabel ?? '--'}`
                            : isFastMidStrategy
                            ? '3s 极速可实盘'
                            : selectedWindow.windowSeconds === 20
                              ? '20s 仅模拟'
                              : citySignalWindowMode === 'simulate' || citySignalWindowMode === 'off'
                                ? '城市报时窗口外，仅模拟'
                                : `${selectedWindow.windowLabel ?? '5s/10s'} 可实盘`
                      }
                    />
                    <SummaryCell label="最终实盘状态" value={selectedOrder ? orderReasonText(selectedOrder.reason) : '等待订单记录'} />
                  </div>
                </div>

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-gray-900">{isFastReverseYesStrategy ? '反向 YES 入场执行' : '实盘订单'}</div>
                    {selectedOrder ? (
                      <span className={`rounded-md px-2 py-1 text-xs font-semibold ${orderStatusClass(selectedOrder.status)}`}>{orderStatusText(selectedOrder.status)}</span>
                    ) : (
                      <span className="rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-700">暂无记录</span>
                    )}
                  </div>
                  {selectedOrder ? (
                    <>
                      <div className="mt-3 grid gap-2 md:grid-cols-2">
                        <SummaryCell label="动作" value={isFastReverseYesStrategy ? 'GTD BUY YES（入场）' : `${selectedOrder.side} 当前桶 ${selectedOrder.outcome}`} />
                        <SummaryCell label={isFastReverseYesStrategy ? '计划数量 / 类型' : '金额 / 类型'} value={isFastReverseYesStrategy ? `5 shares / ${selectedOrder.order_type}` : `${formatUsd(selectedOrder.notional_usd)} / ${selectedOrder.order_type}`} />
                        <SummaryCell label={isFastReverseYesStrategy ? 'YES bid / 入场门槛' : '观察 ask / 上限'} value={isFastReverseYesStrategy ? `${formatPrice(reverseYesBid)} / 25c` : `${formatPrice(selectedOrder.observed_ask)} / ${formatPrice(selectedOrder.price_cap)}`} />
                        <SummaryCell label="触发时间" value={formatClockMs(selectedSignal.triggered_at)} />
                        <SummaryCell label="下单尝试" value={formatClockMs(selectedOrder.attempted_at)} />
                        <SummaryCell label="触发到下单" value={formatLatencyMs(selectedSignal.triggered_at, selectedOrder.attempted_at)} />
                      </div>
                      <div className="mt-3 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">原因：{orderReasonText(selectedOrder.reason)}</div>
                      {selectedOrder.error ? <div className="mt-2 max-h-32 overflow-auto rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{selectedOrder.error}</div> : null}
                      <div className="mt-2 break-all rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">tokenId: {selectedOrder.token_id}</div>
                    </>
                  ) : (
                    <div className="mt-3 rounded-lg bg-gray-50 px-3 py-4 text-center text-xs text-gray-500">新触发的闪崩信号会在这里显示下单结果。</div>
                  )}
                </div>

                <div className="mt-5 rounded-lg border border-gray-200 p-4">
                  <div className="text-sm font-semibold text-gray-900">规则判定</div>
                  <div className="mt-1 text-xs text-gray-500">闪崩信号只看当前桶：不同策略使用不同盘口前置规则，命中后再进入下单前纠正。</div>
                  <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {flashStrategy === 'bid_ask_amount_drop'
                        ? `Bid/Ask同跌标准：仅在城市报时窗口内发现信号；YES bid 与 YES ask 在 5s / 10s / 15s 同一窗口内同时下跌 >= ${bidAskDropThresholdText}；当前桶 NO bid 必须高于下一桶 NO bid；必须是有效最低档。所有窗口均仅模拟，继续完成规则判定与成交确认，但不向 Polymarket 提交订单。`
                      : flashStrategy === 'no_bid_ask_rise'
                        ? `NO Bid/Ask共涨标准：只跑 5s / 10s 窗口；NO bid 上涨 > ${noBidRiseThresholdText}，NO ask 上涨 > ${noAskRiseThresholdText}，NO mid 上涨 >= ${noMidRiseThresholdText}；当前桶 NO bid 必须高于下一桶 NO bid；必须是有效最低档。所有窗口均仅模拟，继续完成规则判定与成交确认，但不向 Polymarket 提交订单。`
                      : isFastMidStrategy
                        ? '极速策略的完整标准和 rolling 3s 采样依据已在上方“极速证据”展示；下方仅展示本次规则判定与下单前纠正结果。'
                      : flashStrategy === 'dual_drop'
                        ? 'Bid/Ask共振为旧策略，已停用，不再产生新信号。该详情仅用于查看历史记录。'
                        : '该策略已停用，不再产生新信号。'}
                  </div>
                  <div className="mt-3 grid gap-2">
                    {[
                      ...(isFastMidStrategy
                        ? [
                            {
                              title: `NO mid ${flashNoMidRise?.windowLabel ?? '3s'} 极速上涨`,
                              value: `NO mid ${formatPrice(flashFastMidEvidence?.from ?? flashNoMidRise?.from)} -> ${formatPrice(flashFastMidEvidence?.now ?? flashNoMidRise?.now)}，上涨 ${formatSigned(flashFastMidEvidence?.rise ?? flashNoMidRise?.rise)}`,
                              threshold: `${flashNoMidRise?.windowLabel ?? '3s'} 内上涨 >= ${fastNoMidRiseThresholdText}`,
                            },
                          ]
                        : isNoBidAskRiseStrategy
                        ? [
                            {
                              title: `NO bid ${flashNoBidRise?.windowLabel ?? '--'} 内上涨`,
                              value: `NO bid ${formatPrice(flashNoBidRise?.from)} -> ${formatPrice(flashNoBidRise?.now)}，上涨 ${formatSigned(flashNoBidRise?.rise)}`,
                              threshold: `${flashNoBidRise?.windowLabel ?? '5s/10s'} 内上涨 > ${noBidRiseThresholdText}`,
                            },
                            {
                              title: `NO ask ${flashNoAskRise?.windowLabel ?? '--'} 内上涨`,
                              value: `NO ask ${formatPrice(flashNoAskRise?.from)} -> ${formatPrice(flashNoAskRise?.now)}，上涨 ${formatSigned(flashNoAskRise?.rise)}`,
                              threshold: `${flashNoAskRise?.windowLabel ?? '5s/10s'} 内上涨 > ${noAskRiseThresholdText}`,
                            },
                            {
                              title: `NO mid ${flashNoMidRise?.windowLabel ?? '--'} 内上涨`,
                              value: `NO mid ${formatPrice(flashNoMidRise?.from)} -> ${formatPrice(flashNoMidRise?.now)}，上涨 ${formatSigned(flashNoMidRise?.rise)}`,
                              threshold: `${flashNoMidRise?.windowLabel ?? '5s/10s'} 内上涨 >= ${noMidRiseThresholdText}`,
                            },
                          ]
                        : [
                            {
                              title: flashStrategy === 'bid_ask_amount_drop' ? `YES bid ${flash?.windowLabel ?? '--'} 内下跌 >= ${bidAskDropThresholdText}` : flashStrategy === 'dual_drop' ? `已停用策略：YES bid ${flash?.windowLabel ?? '--'} 内明显下跌` : `已停用策略`,
                              value: `YES bid ${formatPrice(flash?.from)} -> ${formatPrice(flash?.now)}，下跌 ${formatMagnitude(flash?.fall)} / ${typeof flash?.ratio === 'number' ? `${Math.round(flash.ratio * 100)}%` : '--'}`,
                              threshold: flashStrategy === 'bid_ask_amount_drop' ? `${flash?.windowLabel ?? '5s/10s/15s'} 内下跌 >= ${bidAskDropThresholdText}` : flashStrategy === 'dual_drop' ? `${flash?.windowLabel ?? '5s/10s/20s'} 内跌幅 >= 25%，且 > 10c` : '不再启用',
                            },
                            ...(flashStrategy === 'dual_drop' || flashStrategy === 'bid_ask_amount_drop'
                              ? [{
                                  title: `YES ask ${flash?.windowLabel ?? '--'} 内同步下跌`,
                                  value: `YES ask ${formatPrice(flashAskDrop?.from)} -> ${formatPrice(flashAskDrop?.now)}，下跌 ${formatMagnitude(flashAskDrop?.fall)} / ${typeof flashAskDrop?.ratio === 'number' ? `${Math.round(flashAskDrop.ratio * 100)}%` : '--'}`,
                                  threshold: flashStrategy === 'bid_ask_amount_drop' ? `${flash?.windowLabel ?? '5s/10s/15s'} 内下跌 >= ${bidAskDropThresholdText}` : `${flash?.windowLabel ?? '5s/10s/20s'} 内跌幅 >= 15%，且 > 10c`,
                                }]
                              : []),
                          ]),
                      ...(isFastMidStrategy ? [] : [{
                        title: '当前 NO bid 高于下一桶',
                        value: `当前 ${formatPrice(selectedSignal.old_no_now)}；下一桶 ${nextLineLabel && nextLineLabel !== 'na' ? `${nextLineLabel} ` : ''}${nextNoBid && nextNoBid !== 'na' ? formatPrice(Number(nextNoBid)) : '--'}`,
                        threshold: '要求 当前桶 NO bid > 下一桶 NO bid',
                      }]),
                      {
                        title: '必须是有效最低档',
                        value: isLowestLine
                          ? `当前 ${selectedSignal.old_line_label} 是有效最低档`
                          : `当前 ${selectedSignal.old_line_label} 不是有效最低档`,
                        threshold: effectiveLowestLineIndex != null && lineCount != null
                          ? `有效最低档：${Number(effectiveLowestLineIndex) + 1} / ${lineCount}，${effectiveLowestLineLabel ?? '--'}；阈值 ${effectiveLowestMaxNoAsk ? `NO ask <= ${formatThresholdPrice(Number(effectiveLowestMaxNoAsk))}` : 'NO ask <= 99.5c'}`
                          : '要求当前桶等于有效最低档',
                      },
                    ].map((rule, index) => (
                      <div key={rule.title} className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm font-semibold text-gray-900">{index + 1}. {rule.title}</div>
                          <div className="rounded-md bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700">通过</div>
                        </div>
                        <div className="mt-2 grid gap-1 text-xs text-gray-600 md:grid-cols-2">
                          <div>当前：{rule.value}</div>
                          <div>阈值：{rule.threshold}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="px-5 py-20 text-center text-sm text-gray-500">选择一条闪崩信号查看详情</div>
            )}
          </section>
        </div>
      </div>
      {cityTimeDialogOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6" onClick={() => setCityTimeDialogOpen(false)}>
          <div
            className="max-h-[82vh] w-full max-w-4xl overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-gray-950">城市时间</div>
                <div className="mt-0.5 text-xs text-gray-500">按时区排序，点击城市打开 Polymarket。</div>
              </div>
              <button
                type="button"
                onClick={() => setCityTimeDialogOpen(false)}
                className="rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50"
              >
                关闭
              </button>
            </div>
            <div className="max-h-[72vh] overflow-auto">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead className="sticky top-0 bg-gray-50 text-gray-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">城市</th>
                    <th className="w-52 px-3 py-2 font-medium">报时窗口</th>
                    <th className="w-24 px-3 py-2 font-medium">时区</th>
                    <th className="w-28 px-3 py-2 font-medium">日期</th>
                    <th className="w-32 px-3 py-2 text-right font-medium">时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {cityTimeList.map((city) => {
                    const eventHref = `https://polymarket.com/event/highest-temperature-in-${city.nameEn.toLowerCase().replace(/\s+/g, '-')}-on-${cityTimeUrlDate}`
                    return (
                      <tr key={city.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0 text-gray-500">{city.country}</span>
                            <a
                              href={eventHref}
                              target="_blank"
                              rel="noreferrer"
                              className="font-semibold text-gray-950 hover:text-teal-700 hover:underline"
                            >
                              {city.nameEn}
                            </a>
                            <span className="text-gray-400">{city.nameCn}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <span className="inline-flex rounded-md bg-sky-50 px-2 py-1 font-mono text-[11px] font-semibold text-sky-700">
                            {cityReportWindowText(city)}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-gray-500">{city.utcOffset}</td>
                        <td className="px-3 py-2 text-gray-500">{currentDates[city.id] || '--'}</td>
                        <td className="px-3 py-2 text-right font-mono text-base font-semibold text-teal-700">{currentTimes[city.id] || '--:--:--'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
      {volatileDialogOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6" onClick={() => setVolatileDialogOpen(false)}>
          <div
            className="max-h-[80vh] w-full max-w-3xl overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
              <div>
                <div className="text-sm font-semibold text-gray-950">盘口异动已过滤</div>
                <div className="mt-0.5 text-xs text-gray-500">被判定为盘口异动的目标桶，不参与闪崩信号。</div>
              </div>
              <button
                type="button"
                onClick={() => setVolatileDialogOpen(false)}
                className="rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50"
              >
                关闭
              </button>
            </div>
            <div className="max-h-[64vh] overflow-auto p-3">
              <div className="mb-3 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <div className="font-semibold">异动规则</div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  <span>对象：当前桶 YES bid/ask 中值</span>
                  <span>3m 振幅 &gt;= 30c</span>
                  <span>10m 振幅 &gt;= 40c</span>
                  <span>采样：10s 或中值变化 &gt;= 1c</span>
                  <span>过滤：45m；若期间出现更新的异动窗口，则从新检测时间重新计算过期</span>
                </div>
              </div>
              {volatileBlocked.length ? (
                <div className="space-y-2">
                  {volatileBlocked.map((item) => (
                    <div key={`${item.eventSlug}:${item.line}`} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-600">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <div className="truncate font-semibold text-gray-950">{item.city} · {item.line}</div>
                          {polymarketEventHref(item.eventSlug) ? (
                            <a
                              href={polymarketEventHref(item.eventSlug) ?? undefined}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-gray-200 text-gray-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                              aria-label={`打开 ${item.city} Polymarket`}
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          ) : null}
                        </div>
                        <div className="text-gray-500">检测 {formatClockSeconds(item.detectedAt)}</div>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-gray-600">
                        <span>{item.windowLabel ?? '10m'} 振幅 {formatMagnitude(item.range)}</span>
                        <span>YES mid {formatPrice(item.lowBid)} - {formatPrice(item.highBid)}</span>
                        <span>窗口 {formatClockSeconds(item.windowStartAt)} - {formatClockSeconds(item.windowEndAt)}</span>
                        <span>过期 {formatClockSeconds(item.expiresAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-gray-200 px-4 py-10 text-center text-sm text-gray-500">暂无盘口异动过滤记录</div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </PCLayout>
  )
}
