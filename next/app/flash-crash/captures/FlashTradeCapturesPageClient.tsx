'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, ExternalLink, PauseCircle, PlayCircle, RefreshCw, Square } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'

type CaptureSession = {
  id: number
  signal_id: number | null
  city_name: string
  event_slug: string
  event_title: string
  line_label: string
  temp_c: number | null
  yes_asset_id: string
  no_asset_id: string
  status: 'running' | 'stopped' | 'expired'
  started_at: string
  stopped_at: string | null
}

type CaptureEvent = {
  id: number
  session_id: number
  asset_id: string
  token_side: 'YES' | 'NO'
  trade_side: 'BUY' | 'SELL'
  price: number
  size: number
  notional: number
  trade_timestamp: string
  received_at: string
  raw_json: string
}

type CaptureDetail = {
  session: CaptureSession
  events: CaptureEvent[]
}

type CapturesResponse = {
  success: boolean
  captures?: CaptureDetail[]
  error?: string
  detail?: string
}

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}c`
}

function formatUsd(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `$${value.toFixed(value >= 10 ? 0 : 2)}`
}

function notionalClass(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'text-gray-700'
  if (value >= 100) return 'font-bold text-rose-700'
  if (value >= 50) return 'font-semibold text-orange-700'
  if (value >= 10) return 'font-medium text-amber-700'
  return 'text-gray-700'
}

function formatShares(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '0'
  return value >= 100 ? value.toFixed(0) : value.toFixed(2)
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

function ageLabel(value: string | null | undefined) {
  if (!value) return '--'
  const ms = Date.now() - new Date(value).getTime()
  if (!Number.isFinite(ms) || ms < 0) return '--'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s 前`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s 前`
}

function polymarketEventHref(eventSlug: string | null | undefined) {
  if (!eventSlug) return null
  return `https://polymarket.com/event/${eventSlug}`
}

function groupSummary(events: CaptureEvent[]) {
  return events.reduce(
    (acc, event) => {
      acc.count += 1
      acc.shares += event.size
      acc.notional += event.notional
      return acc
    },
    { count: 0, shares: 0, notional: 0 },
  )
}

function captureKey(capture: CaptureDetail) {
  const session = capture.session
  return `${session.event_slug}:${session.yes_asset_id}:${session.no_asset_id}`
}

function preferCapture(current: CaptureDetail | undefined, next: CaptureDetail) {
  if (!current) return next
  if (current.session.status !== 'running' && next.session.status === 'running') return next
  if (current.session.status === 'running' && next.session.status !== 'running') return current
  return new Date(next.session.started_at).getTime() > new Date(current.session.started_at).getTime() ? next : current
}

function StatusBadge({ status }: { status: CaptureSession['status'] }) {
  if (status === 'running') {
    return <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700"><PlayCircle className="h-3 w-3" />录制中</span>
  }
  if (status === 'expired') {
    return <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600"><PauseCircle className="h-3 w-3" />已过期</span>
  }
  return <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600"><Square className="h-3 w-3" />已停止</span>
}

function TradeDirection({ event }: { event: CaptureEvent }) {
  const isUp = (event.trade_side === 'BUY' && event.token_side === 'NO') || (event.trade_side === 'SELL' && event.token_side === 'YES')
  const Icon = isUp ? ArrowUpRight : ArrowDownRight
  return (
    <span className={`inline-flex items-center gap-1 font-semibold ${isUp ? 'text-emerald-700' : 'text-rose-700'}`}>
      <Icon className="h-3.5 w-3.5" />
      {event.trade_side} {event.token_side}
    </span>
  )
}

function TradeEventTable({ events }: { events: CaptureEvent[] }) {
  const summary = groupSummary(events)
  return (
    <div className="rounded-lg border border-gray-100 bg-white">
      <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
        <div className="text-sm font-semibold text-gray-900">成交明细</div>
        <div className="text-xs text-gray-500">{summary.count} 笔 · {formatUsd(summary.notional)} · {formatShares(summary.shares)}sh</div>
      </div>
      <div className="max-h-[680px] overflow-auto">
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead className="sticky top-0 bg-gray-50 text-gray-500">
            <tr>
              <th className="px-3 py-2 font-medium">trade 时间</th>
              <th className="px-3 py-2 font-medium">收到</th>
              <th className="px-3 py-2 font-medium">token</th>
              <th className="px-3 py-2 font-medium">方向</th>
              <th className="px-3 py-2 font-medium">价格</th>
              <th className="px-3 py-2 font-medium">份额</th>
              <th className="px-3 py-2 font-medium">金额</th>
              <th className="px-3 py-2 font-medium">raw</th>
            </tr>
          </thead>
          <tbody>
            {events.length ? events.map((event) => (
              <tr key={event.id} className="border-t border-gray-100 odd:bg-white even:bg-gray-50/40">
                <td className="px-3 py-2 text-gray-700">{formatClockMs(event.trade_timestamp)}</td>
                <td className="px-3 py-2 text-gray-500">{formatClockMs(event.received_at)}</td>
                <td className="px-3 py-2 font-semibold text-gray-900">{event.token_side}</td>
                <td className="px-3 py-2"><TradeDirection event={event} /></td>
                <td className="px-3 py-2 font-semibold text-gray-900">{formatPrice(event.price)}</td>
                <td className="px-3 py-2 text-gray-700">{formatShares(event.size)}</td>
                <td className={`px-3 py-2 ${notionalClass(event.notional)}`}>{formatUsd(event.notional)}</td>
                <td className="px-3 py-2">
                  <details>
                    <summary className="cursor-pointer text-gray-400 hover:text-gray-700">查看</summary>
                    <pre className="mt-1 max-w-[420px] whitespace-pre-wrap break-all rounded bg-gray-50 p-2 text-[10px] text-gray-500">{event.raw_json}</pre>
                  </details>
                </td>
              </tr>
            )) : (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-gray-400">暂无成交</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function FlashTradeCapturesPage() {
  const [captures, setCaptures] = useState<CaptureDetail[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [runningOnly, setRunningOnly] = useState(false)
  const [loading, setLoading] = useState(false)
  const [stoppingId, setStoppingId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadCaptures = useCallback(async (options: { runningOnlyOverride?: boolean; selectId?: number } = {}) => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: '100' })
      const shouldFilterRunning = options.runningOnlyOverride ?? runningOnly
      if (shouldFilterRunning) params.set('status', 'running')
      const response = await fetch(`/api/flash-crash/captures?${params.toString()}`, { cache: 'no-store' })
      const json = (await response.json()) as CapturesResponse
      if (!json.success) throw new Error(json.detail || json.error || '加载录制失败')
      const nextCaptures = json.captures ?? []
      setCaptures(nextCaptures)
      setSelectedId((current) => options.selectId ?? current ?? nextCaptures[0]?.session.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载录制失败')
    } finally {
      setLoading(false)
    }
  }, [runningOnly])

  useEffect(() => {
    void loadCaptures()
  }, [loadCaptures])

  const selected = captures.find((capture) => capture.session.id === selectedId) ?? captures[0] ?? null
  const visibleCaptures = useMemo(() => {
    const byKey = new Map<string, CaptureDetail>()
    captures.forEach((capture) => {
      const key = captureKey(capture)
      byKey.set(key, preferCapture(byKey.get(key), capture))
    })
    if (selected && !byKey.has(captureKey(selected))) {
      byKey.set(captureKey(selected), selected)
    }
    const values = Array.from(byKey.values())
    if (selected && !values.some((capture) => capture.session.id === selected.session.id)) {
      values.unshift(selected)
    }
    return values.sort((left, right) => new Date(right.session.started_at).getTime() - new Date(left.session.started_at).getTime())
  }, [captures, selected])
  const visibleSelected = visibleCaptures.find((capture) => capture.session.id === selectedId) ?? visibleCaptures[0] ?? selected
  const selectedEvents = useMemo(
    () =>
      [...(visibleSelected?.events ?? [])].sort((a, b) => {
        const timeDiff = new Date(b.trade_timestamp).getTime() - new Date(a.trade_timestamp).getTime()
        return timeDiff || b.id - a.id
      }),
    [visibleSelected],
  )

  async function stopCapture(sessionId: number) {
    setStoppingId(sessionId)
    setError(null)
    try {
      const response = await fetch(`/api/flash-crash/captures/${sessionId}`, { method: 'POST' })
      const json = (await response.json()) as { success: boolean; error?: string; detail?: string }
      if (!json.success) throw new Error(json.detail || json.error || '停止失败')
      setRunningOnly(false)
      await loadCaptures({ runningOnlyOverride: false, selectId: sessionId })
    } catch (err) {
      setError(err instanceof Error ? err.message : '停止失败')
    } finally {
      setStoppingId(null)
    }
  }

  return (
    <PCLayout>
      <div className="mx-auto max-w-7xl px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-gray-950">Trade Capture</h1>
            <Link href="/flash-crash" className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
              返回闪崩
            </Link>
            <Link href="/captures/replay" className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
              时光回溯
            </Link>
            <span className="rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-500">
              sessions <strong className="ml-1 text-gray-900">{visibleCaptures.length}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
              <input type="checkbox" checked={runningOnly} onChange={(event) => setRunningOnly(event.target.checked)} />
              只看录制中
            </label>
            <button
              onClick={() => void loadCaptures()}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>

        {error ? <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

        <section className="rounded-lg border border-gray-200 bg-white">
          <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2">
            <div className="text-sm font-semibold text-gray-900">录制档位</div>
            <div className="text-xs text-gray-500">点击档位查看下方 event；录制中可停止</div>
          </div>
          <div className="max-h-56 overflow-auto p-2">
            {visibleCaptures.length ? (
              <div className="grid gap-1.5 md:grid-cols-3 xl:grid-cols-4">
                {visibleCaptures.map((capture) => {
                  const session = capture.session
                  const lastEvent = capture.events[0]
                  const isSelected = visibleSelected?.session.id === session.id
                  return (
                    <div
                      key={session.id}
                      className={`rounded-md border px-2.5 py-2 transition ${
                        isSelected ? 'border-rose-300 bg-rose-50' : 'border-gray-100 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" onClick={() => setSelectedId(session.id)} className="min-w-0 flex-1 text-left">
                          <div className="truncate text-[13px] font-semibold text-gray-950">{session.city_name}</div>
                        </button>
                        <button type="button" onClick={() => setSelectedId(session.id)}>
                          <StatusBadge status={session.status} />
                        </button>
                      </div>
                      <button type="button" onClick={() => setSelectedId(session.id)} className="mt-1 grid w-full grid-cols-2 gap-x-2 gap-y-0.5 text-left text-[11px] text-gray-500">
                        <span className="font-medium text-gray-700">{session.line_label}</span>
                        <span>{capture.events.length} 笔</span>
                        <span>最近 {ageLabel(lastEvent?.trade_timestamp)}</span>
                        <span className="truncate">{formatTime(session.started_at)}</span>
                      </button>
                      {session.status === 'running' ? (
                        <div className="mt-1.5 flex justify-end">
                          <button
                            type="button"
                            onClick={() => void stopCapture(session.id)}
                            disabled={stoppingId === session.id}
                            className="inline-flex h-6 items-center gap-1 rounded-md border border-rose-200 bg-white px-2 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                          >
                            <Square className="h-3 w-3" />
                            停止
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="px-4 py-12 text-center text-sm text-gray-500">暂无录制</div>
            )}
          </div>
        </section>

        <section className="mt-4 rounded-lg border border-gray-200 bg-white">
          {visibleSelected ? (
            <div className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-lg font-semibold text-gray-950">{visibleSelected.session.city_name}</div>
                    <StatusBadge status={visibleSelected.session.status} />
                    {polymarketEventHref(visibleSelected.session.event_slug) ? (
                      <a
                        href={polymarketEventHref(visibleSelected.session.event_slug) ?? undefined}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                        aria-label="打开 Polymarket"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : null}
                  </div>
                  <div className="mt-1 text-sm text-gray-500">{visibleSelected.session.event_title || visibleSelected.session.event_slug}</div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs text-gray-500">
                    <span className="rounded-md bg-gray-100 px-2 py-1">目标桶 {visibleSelected.session.line_label}</span>
                    <span className="rounded-md bg-gray-100 px-2 py-1">YES {visibleSelected.session.yes_asset_id.slice(0, 8)}...</span>
                    <span className="rounded-md bg-gray-100 px-2 py-1">NO {visibleSelected.session.no_asset_id.slice(0, 8)}...</span>
                    <span className="rounded-md bg-gray-100 px-2 py-1">开始 {formatTime(visibleSelected.session.started_at)}</span>
                  </div>
                </div>
                {visibleSelected.session.status === 'running' ? (
                  <button
                    onClick={() => void stopCapture(visibleSelected.session.id)}
                    disabled={stoppingId === visibleSelected.session.id}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                  >
                    <Square className="h-3.5 w-3.5" />
                    停止录制
                  </button>
                ) : null}
              </div>

              <div className="mt-4">
                <TradeEventTable events={selectedEvents} />
              </div>
            </div>
          ) : (
            <div className="px-5 py-20 text-center text-sm text-gray-500">选择一个录制档位</div>
          )}
        </section>
      </div>
    </PCLayout>
  )
}
