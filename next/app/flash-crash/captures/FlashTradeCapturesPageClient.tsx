'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, PauseCircle, PlayCircle, RefreshCw, Square } from 'lucide-react'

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

function eventGroups(events: CaptureEvent[]) {
  return {
    yesBuy: events.filter((event) => event.token_side === 'YES' && event.trade_side === 'BUY'),
    yesSell: events.filter((event) => event.token_side === 'YES' && event.trade_side === 'SELL'),
    noBuy: events.filter((event) => event.token_side === 'NO' && event.trade_side === 'BUY'),
    noSell: events.filter((event) => event.token_side === 'NO' && event.trade_side === 'SELL'),
  }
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

function StatusBadge({ status }: { status: CaptureSession['status'] }) {
  if (status === 'running') {
    return <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700"><PlayCircle className="h-3 w-3" />录制中</span>
  }
  if (status === 'expired') {
    return <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600"><PauseCircle className="h-3 w-3" />已过期</span>
  }
  return <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600"><Square className="h-3 w-3" />已停止</span>
}

function TradeGroupTable({ title, events }: { title: string; events: CaptureEvent[] }) {
  const summary = groupSummary(events)
  return (
    <div className="rounded-lg border border-gray-100 bg-white">
      <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
        <div className="text-sm font-semibold text-gray-900">{title}</div>
        <div className="text-xs text-gray-500">{summary.count} 笔 · {formatUsd(summary.notional)} · {formatShares(summary.shares)}sh</div>
      </div>
      <div className="max-h-72 overflow-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="sticky top-0 bg-gray-50 text-gray-500">
            <tr>
              <th className="px-3 py-2 font-medium">trade 时间</th>
              <th className="px-3 py-2 font-medium">收到</th>
              <th className="px-3 py-2 font-medium">价格</th>
              <th className="px-3 py-2 font-medium">份额</th>
              <th className="px-3 py-2 font-medium">金额</th>
              <th className="px-3 py-2 font-medium">raw</th>
            </tr>
          </thead>
          <tbody>
            {events.length ? events.map((event) => (
              <tr key={event.id} className="border-t border-gray-100 odd:bg-white even:bg-gray-50/40">
                <td className="px-3 py-2 font-medium text-gray-900">{formatClockMs(event.trade_timestamp)}</td>
                <td className="px-3 py-2 text-gray-500">{formatClockMs(event.received_at)}</td>
                <td className="px-3 py-2 font-semibold text-gray-900">{formatPrice(event.price)}</td>
                <td className="px-3 py-2 text-gray-700">{formatShares(event.size)}</td>
                <td className="px-3 py-2 text-gray-700">{formatUsd(event.notional)}</td>
                <td className="px-3 py-2">
                  <details>
                    <summary className="cursor-pointer text-gray-400 hover:text-gray-700">查看</summary>
                    <pre className="mt-1 max-w-[420px] whitespace-pre-wrap break-all rounded bg-gray-50 p-2 text-[10px] text-gray-500">{event.raw_json}</pre>
                  </details>
                </td>
              </tr>
            )) : (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-gray-400">暂无成交</td>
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
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [loading, setLoading] = useState(false)
  const [stoppingId, setStoppingId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadCaptures = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: '100' })
      if (runningOnly) params.set('status', 'running')
      const response = await fetch(`/api/flash-crash/captures?${params.toString()}`, { cache: 'no-store' })
      const json = (await response.json()) as CapturesResponse
      if (!json.success) throw new Error(json.detail || json.error || '加载录制失败')
      const nextCaptures = json.captures ?? []
      setCaptures(nextCaptures)
      setSelectedId((current) => current ?? nextCaptures[0]?.session.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载录制失败')
    } finally {
      setLoading(false)
    }
  }, [runningOnly])

  useEffect(() => {
    void loadCaptures()
  }, [loadCaptures])

  useEffect(() => {
    if (!autoRefresh) return undefined
    const timer = setInterval(() => {
      void loadCaptures()
    }, 2000)
    return () => clearInterval(timer)
  }, [autoRefresh, loadCaptures])

  const selected = captures.find((capture) => capture.session.id === selectedId) ?? captures[0] ?? null
  const selectedEvents = useMemo(() => selected?.events ?? [], [selected])
  const groups = useMemo(() => eventGroups(selectedEvents), [selectedEvents])

  async function stopCapture(sessionId: number) {
    setStoppingId(sessionId)
    setError(null)
    try {
      const response = await fetch(`/api/flash-crash/captures/${sessionId}`, { method: 'POST' })
      const json = (await response.json()) as { success: boolean; error?: string; detail?: string }
      if (!json.success) throw new Error(json.detail || json.error || '停止失败')
      await loadCaptures()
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
            <span className="rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-500">
              sessions <strong className="ml-1 text-gray-900">{captures.length}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
              <input type="checkbox" checked={runningOnly} onChange={(event) => setRunningOnly(event.target.checked)} />
              只看录制中
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
              <input type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />
              自动刷新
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

        <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
          <section className="rounded-lg border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-3 py-2.5 text-sm font-semibold text-gray-900">录制列表</div>
            <div className="max-h-[760px] overflow-auto">
              {captures.length ? captures.map((capture) => {
                const session = capture.session
                const lastEvent = capture.events[0]
                return (
                  <button
                    key={session.id}
                    onClick={() => setSelectedId(session.id)}
                    className={`block w-full border-b border-gray-100 px-3 py-3 text-left hover:bg-gray-50 ${selected?.session.id === session.id ? 'bg-rose-50' : 'bg-white'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-gray-950">{session.city_name}</div>
                        <div className="mt-0.5 text-xs text-gray-500">{session.line_label}</div>
                      </div>
                      <StatusBadge status={session.status} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-xs text-gray-500">
                      <span>{capture.events.length} 笔</span>
                      <span>开始 {formatTime(session.started_at)}</span>
                      <span>最近 {ageLabel(lastEvent?.trade_timestamp)}</span>
                    </div>
                  </button>
                )
              }) : (
                <div className="px-4 py-12 text-center text-sm text-gray-500">暂无录制</div>
              )}
            </div>
          </section>

          <section className="rounded-lg border border-gray-200 bg-white">
            {selected ? (
              <div className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-lg font-semibold text-gray-950">{selected.session.city_name}</div>
                      <StatusBadge status={selected.session.status} />
                      {polymarketEventHref(selected.session.event_slug) ? (
                        <a
                          href={polymarketEventHref(selected.session.event_slug) ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                          aria-label="打开 Polymarket"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                    <div className="mt-1 text-sm text-gray-500">{selected.session.event_title || selected.session.event_slug}</div>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs text-gray-500">
                      <span className="rounded-md bg-gray-100 px-2 py-1">目标桶 {selected.session.line_label}</span>
                      <span className="rounded-md bg-gray-100 px-2 py-1">YES {selected.session.yes_asset_id.slice(0, 8)}...</span>
                      <span className="rounded-md bg-gray-100 px-2 py-1">NO {selected.session.no_asset_id.slice(0, 8)}...</span>
                      <span className="rounded-md bg-gray-100 px-2 py-1">开始 {formatTime(selected.session.started_at)}</span>
                    </div>
                  </div>
                  {selected.session.status === 'running' ? (
                    <button
                      onClick={() => void stopCapture(selected.session.id)}
                      disabled={stoppingId === selected.session.id}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                    >
                      <Square className="h-3.5 w-3.5" />
                      停止录制
                    </button>
                  ) : null}
                </div>

                <div className="mt-4 grid gap-3 md:grid-cols-4">
                  {[
                    ['YES BUY', groups.yesBuy],
                    ['YES SELL', groups.yesSell],
                    ['NO BUY', groups.noBuy],
                    ['NO SELL', groups.noSell],
                  ].map(([label, events]) => {
                    const summary = groupSummary(events as CaptureEvent[])
                    return (
                      <div key={label as string} className="rounded-lg bg-gray-50 p-3">
                        <div className="text-xs text-gray-500">{label as string}</div>
                        <div className="mt-1 text-lg font-semibold text-gray-950">{summary.count}</div>
                        <div className="text-xs text-gray-500">{formatUsd(summary.notional)} / {formatShares(summary.shares)}sh</div>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-4 grid gap-4">
                  <TradeGroupTable title="YES BUY 明细" events={groups.yesBuy} />
                  <TradeGroupTable title="YES SELL 明细" events={groups.yesSell} />
                  <TradeGroupTable title="NO BUY 明细" events={groups.noBuy} />
                  <TradeGroupTable title="NO SELL 明细" events={groups.noSell} />
                </div>
              </div>
            ) : (
              <div className="px-5 py-20 text-center text-sm text-gray-500">选择一个录制 session</div>
            )}
          </section>
        </div>
      </div>
    </PCLayout>
  )
}
