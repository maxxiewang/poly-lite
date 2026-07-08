'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, Loader2, Pause, Play, RefreshCw, SkipBack, SkipForward, Square } from 'lucide-react'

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

type RawCaptureEvent = {
  id: number
  session_id: number
  event_type: string
  asset_id: string
  token_side: 'YES' | 'NO'
  event_timestamp: string | null
  received_at: string
  raw_json: string
}

type SessionsResponse = {
  success: boolean
  captures?: CaptureSession[]
  error?: string
  detail?: string
}

type EventsResponse = {
  success: boolean
  events?: RawCaptureEvent[]
  error?: string
  detail?: string
}

type StopCaptureResponse = {
  success: boolean
  stopped?: boolean
  error?: string
  detail?: string
}

type OrderBookLevel = {
  price: number
  size: number | null
}

type TokenState = {
  bestBid: number | null
  bestAsk: number | null
  lastTradePrice: number | null
  lastTradeSize: number | null
  lastTradeSide: string | null
  bookBidLevels: number
  bookAskLevels: number
  bids: OrderBookLevel[]
  asks: OrderBookLevel[]
  bookRawJson: string | null
  bookUpdatedAt: string | null
  updatedAt: string | null
}

type ReplayState = {
  YES: TokenState
  NO: TokenState
}

const emptyTokenState: TokenState = {
  bestBid: null,
  bestAsk: null,
  lastTradePrice: null,
  lastTradeSize: null,
  lastTradeSide: null,
  bookBidLevels: 0,
  bookAskLevels: 0,
  bids: [],
  asks: [],
  bookRawJson: null,
  bookUpdatedAt: null,
  updatedAt: null,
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

function formatPrice(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value * 100)}c`
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function parseRawJson(value: string) {
  try {
    return JSON.parse(value) as Record<string, unknown>
  } catch {
    return {}
  }
}

function formatRawJson(value: string) {
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

function levelPrice(level: unknown) {
  if (!level || typeof level !== 'object') return null
  const item = level as Record<string, unknown>
  return toNumber(item.price)
}

function levelSize(level: unknown) {
  if (!level || typeof level !== 'object') return null
  const item = level as Record<string, unknown>
  return toNumber(item.size ?? item.amount ?? item.quantity ?? item.shares)
}

function parseBookLevels(levels: unknown[], side: 'bid' | 'ask') {
  return levels
    .map((level) => {
      const price = levelPrice(level)
      if (price == null) return null
      return { price, size: levelSize(level) }
    })
    .filter((level): level is OrderBookLevel => level != null)
    .sort((left, right) => (side === 'bid' ? right.price - left.price : left.price - right.price))
}

function extractMatchingPriceChange(raw: Record<string, unknown>, assetId: string) {
  const changes = Array.isArray(raw.price_changes) ? raw.price_changes : Array.isArray(raw.changes) ? raw.changes : []
  return (
    changes.find((change) => {
      if (!change || typeof change !== 'object') return false
      const item = change as Record<string, unknown>
      return String(item.asset_id || item.assetId || '') === assetId
    }) as Record<string, unknown> | undefined
  )
}

function cloneState(state: ReplayState): ReplayState {
  return {
    YES: { ...state.YES, bids: [...state.YES.bids], asks: [...state.YES.asks] },
    NO: { ...state.NO, bids: [...state.NO.bids], asks: [...state.NO.asks] },
  }
}

function applyRawEvent(state: ReplayState, event: RawCaptureEvent) {
  const next = cloneState(state)
  const token = next[event.token_side]
  const raw = parseRawJson(event.raw_json)
  const eventType = event.event_type

  if (eventType === 'book' || Array.isArray(raw.bids) || Array.isArray(raw.asks)) {
    const bids = Array.isArray(raw.bids) ? raw.bids : []
    const asks = Array.isArray(raw.asks) ? raw.asks : []
    token.bids = parseBookLevels(bids, 'bid')
    token.asks = parseBookLevels(asks, 'ask')
    token.bestBid = token.bids[0]?.price ?? null
    token.bestAsk = token.asks[0]?.price ?? null
    token.bookBidLevels = token.bids.length
    token.bookAskLevels = token.asks.length
    token.bookRawJson = formatRawJson(event.raw_json)
    token.bookUpdatedAt = event.received_at
    token.updatedAt = event.received_at
    return next
  }

  if (eventType === 'price_change') {
    const change = extractMatchingPriceChange(raw, event.asset_id)
    if (change) {
      const bestBid = toNumber(change.best_bid)
      const bestAsk = toNumber(change.best_ask)
      if (bestBid != null) token.bestBid = bestBid
      if (bestAsk != null) token.bestAsk = bestAsk
    }
    token.updatedAt = event.received_at
    return next
  }

  if (eventType === 'best_bid_ask') {
    const bestBid = toNumber(raw.best_bid)
    const bestAsk = toNumber(raw.best_ask)
    if (bestBid != null) token.bestBid = bestBid
    if (bestAsk != null) token.bestAsk = bestAsk
    token.updatedAt = event.received_at
    return next
  }

  if (eventType === 'last_trade_price' || eventType === 'trade') {
    const price = toNumber(raw.price)
    const size = toNumber(raw.size)
    if (price != null) token.lastTradePrice = price
    if (size != null) token.lastTradeSize = size
    token.lastTradeSide = raw.side == null ? null : String(raw.side)
    token.updatedAt = event.received_at
    return next
  }

  token.updatedAt = event.received_at
  return next
}

function buildReplayState(events: RawCaptureEvent[], index: number): ReplayState {
  let state: ReplayState = {
    YES: { ...emptyTokenState },
    NO: { ...emptyTokenState },
  }
  const end = Math.min(index, events.length - 1)
  for (let cursor = 0; cursor <= end; cursor += 1) {
    state = applyRawEvent(state, events[cursor])
  }
  return state
}

function polymarketHref(slug: string) {
  return `https://polymarket.com/event/${slug}`
}

function StatusBadge({ status }: { status: CaptureSession['status'] }) {
  if (status === 'running') return <span className="rounded-md bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700">录制中</span>
  if (status === 'expired') return <span className="rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600">已过期</span>
  return <span className="rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600">已停止</span>
}

function TokenStatePanel({ side, state }: { side: 'YES' | 'NO'; state: TokenState }) {
  return (
    <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-sm font-semibold text-gray-950">{side}</div>
        <div className="text-[11px] text-gray-500">{formatClockMs(state.updatedAt)}</div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-md bg-white px-2 py-2">
          <div className="text-gray-400">bid</div>
          <div className="mt-1 font-mono text-lg font-semibold text-emerald-700">{formatPrice(state.bestBid)}</div>
        </div>
        <div className="rounded-md bg-white px-2 py-2">
          <div className="text-gray-400">ask</div>
          <div className="mt-1 font-mono text-lg font-semibold text-rose-700">{formatPrice(state.bestAsk)}</div>
        </div>
        <div className="rounded-md bg-white px-2 py-2">
          <div className="text-gray-400">last</div>
          <div className="mt-1 font-mono text-sm font-semibold text-gray-900">{formatPrice(state.lastTradePrice)}</div>
        </div>
        <div className="rounded-md bg-white px-2 py-2">
          <div className="text-gray-400">book</div>
          <div className="mt-1 font-mono text-sm font-semibold text-gray-900">
            {state.bookBidLevels}/{state.bookAskLevels}
          </div>
        </div>
      </div>
    </div>
  )
}

function formatSize(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 0 })
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

function OrderBookPanel({ side, state }: { side: 'YES' | 'NO'; state: TokenState }) {
  const rows = Array.from({ length: Math.max(state.bids.length, state.asks.length, 8) }).slice(0, 10)

  return (
    <div className="rounded-lg border border-gray-100 bg-white">
      <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
        <div className="text-sm font-semibold text-gray-900">{side} 订单簿</div>
        <div className="text-[11px] text-gray-500">{state.bookUpdatedAt ? `book ${formatClockMs(state.bookUpdatedAt)}` : '暂无 book 快照'}</div>
      </div>
      {state.bookRawJson ? (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all bg-gray-50 px-3 py-2 font-mono text-[11px] leading-5 text-gray-700">
          {state.bookRawJson}
        </pre>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="bg-gray-50 text-gray-500">
            <tr>
              <th className="px-3 py-2 font-medium">bid</th>
              <th className="px-3 py-2 text-right font-medium">size</th>
              <th className="px-3 py-2 font-medium">ask</th>
              <th className="px-3 py-2 text-right font-medium">size</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((_, index) => {
              const bid = state.bids[index]
              const ask = state.asks[index]
              return (
                <tr key={index} className="border-t border-gray-100">
                  <td className="px-3 py-1.5 font-mono font-semibold text-emerald-700">{bid ? formatPrice(bid.price) : '--'}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-gray-600">{formatSize(bid?.size)}</td>
                  <td className="px-3 py-1.5 font-mono font-semibold text-rose-700">{ask ? formatPrice(ask.price) : '--'}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-gray-600">{formatSize(ask?.size)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

export default function ClobCaptureReplayPage() {
  const [sessions, setSessions] = useState<CaptureSession[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [events, setEvents] = useState<RawCaptureEvent[]>([])
  const [cursor, setCursor] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [loadingEvents, setLoadingEvents] = useState(false)
  const [stoppingIds, setStoppingIds] = useState<Set<number>>(() => new Set())
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('all')
  const [error, setError] = useState<string | null>(null)

  const selectedSession = sessions.find((session) => session.id === selectedId) ?? sessions[0] ?? null
  const selectedSessionId = selectedSession?.id ?? null
  const currentEvent = events[cursor] ?? null

  const replayState = useMemo(() => buildReplayState(events, cursor), [events, cursor])
  const eventCounts = useMemo(() => {
    return events.reduce<Record<string, number>>((acc, event) => {
      acc[event.event_type] = (acc[event.event_type] ?? 0) + 1
      return acc
    }, {})
  }, [events])
  const tableEvents = useMemo(() => {
    if (eventTypeFilter === 'all') return events
    return events.filter((event) => event.event_type === eventTypeFilter)
  }, [eventTypeFilter, events])

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true)
    setError(null)
    try {
      const response = await fetch('/api/clob-captures?limit=200', { cache: 'no-store' })
      const payload = (await response.json()) as SessionsResponse
      if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || '加载录制失败')
      const nextSessions = payload.captures ?? []
      setSessions(nextSessions)
      setSelectedId((current) => current ?? nextSessions[0]?.id ?? null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载录制失败')
    } finally {
      setLoadingSessions(false)
    }
  }, [])

  const loadEvents = useCallback(async (sessionId: number) => {
    setLoadingEvents(true)
    setError(null)
    setPlaying(false)
    try {
      const response = await fetch(`/api/clob-captures/${sessionId}/events?limit=10000`, { cache: 'no-store' })
      const payload = (await response.json()) as EventsResponse
      if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || '加载事件失败')
      const sorted = [...(payload.events ?? [])].sort((left, right) => {
        const timeDiff = new Date(left.received_at).getTime() - new Date(right.received_at).getTime()
        return timeDiff || left.id - right.id
      })
      setEvents(sorted)
      setCursor(0)
      setEventTypeFilter('all')
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载事件失败')
      setEvents([])
      setCursor(0)
    } finally {
      setLoadingEvents(false)
    }
  }, [])

  useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  useEffect(() => {
    if (selectedSessionId != null) void loadEvents(selectedSessionId)
  }, [loadEvents, selectedSessionId])

  useEffect(() => {
    if (!playing || events.length <= 1) return
    const timer = setInterval(() => {
      setCursor((current) => {
        if (current >= events.length - 1) {
          setPlaying(false)
          return current
        }
        return current + 1
      })
    }, 250)
    return () => clearInterval(timer)
  }, [events.length, playing])

  function selectSession(id: number) {
    setSelectedId(id)
    setPlaying(false)
  }

  async function stopCaptureSession(id: number) {
    if (stoppingIds.has(id)) return
    setStoppingIds((current) => new Set(current).add(id))
    setError(null)
    try {
      const response = await fetch(`/api/clob-captures/${id}`, { method: 'POST' })
      const payload = (await response.json()) as StopCaptureResponse
      if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || '停止录制失败')
      setSessions((current) =>
        current.map((session) =>
          session.id === id
            ? {
                ...session,
                status: 'stopped',
                stopped_at: new Date().toISOString(),
              }
            : session,
        ),
      )
      if (selectedSession?.id === id) void loadEvents(id)
    } catch (stopError) {
      setError(stopError instanceof Error ? stopError.message : '停止录制失败')
    } finally {
      setStoppingIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
  }

  return (
    <PCLayout>
      <div className="mx-auto max-w-7xl px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-gray-950">CLOB Replay</h1>
            <Link href="/captures" className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
              返回录制明细
            </Link>
            <span className="rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-500">
              sessions <strong className="ml-1 text-gray-900">{sessions.length}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadSessions()}
            disabled={loadingSessions}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>

        {error ? <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <section className="rounded-lg border border-gray-200 bg-white">
            <div className="border-b border-gray-200 px-3 py-2">
              <div className="text-sm font-semibold text-gray-900">录制 Session</div>
            </div>
            <div className="max-h-[calc(100vh-170px)] overflow-auto p-2">
              {sessions.length ? (
                <div className="grid gap-1.5">
                  {sessions.map((session) => {
                    const selected = selectedSession?.id === session.id
                    const stopping = stoppingIds.has(session.id)
                    return (
                      <div
                        key={session.id}
                        onClick={() => selectSession(session.id)}
                        className={`cursor-pointer rounded-md border px-3 py-2 text-left transition ${
                          selected ? 'border-teal-300 bg-teal-50' : 'border-gray-100 bg-white hover:border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="truncate text-sm font-semibold text-gray-950">{session.city_name}</div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <StatusBadge status={session.status} />
                            {session.status === 'running' ? (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  void stopCaptureSession(session.id)
                                }}
                                disabled={stopping}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-200 bg-white px-2 text-xs font-medium text-gray-700 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60"
                                title="停止录制"
                              >
                                {stopping ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
                                停止
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-1 text-xs text-gray-600">{session.line_label}</div>
                        <div className="mt-1 text-[11px] text-gray-400">{formatTime(session.started_at)}</div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="px-4 py-12 text-center text-sm text-gray-500">暂无 CLOB 录制</div>
              )}
            </div>
          </section>

          <section className="rounded-lg border border-gray-200 bg-white">
            {selectedSession ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 px-4 py-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold text-gray-950">{selectedSession.city_name}</h2>
                      <StatusBadge status={selectedSession.status} />
                      <a
                        href={polymarketHref(selectedSession.event_slug)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-200 bg-white px-2 text-xs font-medium text-gray-600 hover:text-teal-700"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Polymarket
                      </a>
                    </div>
                    <div className="mt-1 text-sm text-gray-500">{selectedSession.event_title}</div>
                    <div className="mt-1 text-xs text-gray-400">
                      {selectedSession.line_label} · {formatTime(selectedSession.started_at)}
                    </div>
                  </div>
                  <div className="text-right text-xs text-gray-500">
                    <div>{events.length} events</div>
                    <div>{currentEvent ? formatClockMs(currentEvent.received_at) : '--'}</div>
                  </div>
                </div>

                <div className="space-y-4 p-4">
                  <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCursor(0)}
                        disabled={!events.length}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 disabled:opacity-40"
                      >
                        <SkipBack className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlaying((value) => !value)}
                        disabled={events.length <= 1}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-900 hover:bg-gray-50 disabled:opacity-40"
                      >
                        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCursor(Math.max(0, events.length - 1))}
                        disabled={!events.length}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 disabled:opacity-40"
                      >
                        <SkipForward className="h-4 w-4" />
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, events.length - 1)}
                        value={cursor}
                        onChange={(event) => {
                          setPlaying(false)
                          setCursor(Number(event.target.value))
                        }}
                        className="min-w-[220px] flex-1"
                        disabled={!events.length}
                      />
                      <div className="w-24 text-right font-mono text-xs text-gray-600">
                        {events.length ? `${cursor + 1}/${events.length}` : loadingEvents ? '加载中' : '0/0'}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-gray-500">
                      <button
                        type="button"
                        onClick={() => setEventTypeFilter('all')}
                        className={`rounded-md px-2 py-1 ${eventTypeFilter === 'all' ? 'bg-teal-100 font-semibold text-teal-800' : 'bg-white hover:bg-gray-50'}`}
                      >
                        全部 {events.length}
                      </button>
                      {Object.entries(eventCounts).map(([type, count]) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => setEventTypeFilter(type)}
                          className={`rounded-md px-2 py-1 ${eventTypeFilter === type ? 'bg-teal-100 font-semibold text-teal-800' : 'bg-white hover:bg-gray-50'}`}
                        >
                          {type} {count}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <TokenStatePanel side="YES" state={replayState.YES} />
                    <TokenStatePanel side="NO" state={replayState.NO} />
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <OrderBookPanel side="YES" state={replayState.YES} />
                    <OrderBookPanel side="NO" state={replayState.NO} />
                  </div>

                  <div className="rounded-lg border border-gray-100 bg-white">
                    <div className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
                      <div className="text-sm font-semibold text-gray-900">事件明细</div>
                      <div className="text-xs text-gray-500">
                        {currentEvent ? `${currentEvent.event_type} · ${currentEvent.token_side}` : '--'}
                      </div>
                    </div>
                    <div className="max-h-[520px] overflow-auto">
                      <table className="w-full min-w-[820px] text-left text-xs">
                        <thead className="sticky top-0 bg-gray-50 text-gray-500">
                          <tr>
                            <th className="px-3 py-2 font-medium">收到</th>
                            <th className="px-3 py-2 font-medium">类型</th>
                            <th className="px-3 py-2 font-medium">token</th>
                            <th className="px-3 py-2 font-medium">asset</th>
                            <th className="px-3 py-2 font-medium">raw</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tableEvents.length ? (
                            tableEvents.map((event) => {
                              const index = events.findIndex((item) => item.id === event.id)
                              return (
                              <tr
                                key={event.id}
                                className={`border-t border-gray-100 ${index === cursor ? 'bg-teal-50' : index < cursor ? 'bg-gray-50/60' : 'bg-white'}`}
                              >
                                <td className="px-3 py-2 font-mono text-gray-700">{formatClockMs(event.received_at)}</td>
                                <td className="px-3 py-2 font-semibold text-gray-900">{event.event_type}</td>
                                <td className="px-3 py-2 font-semibold text-gray-900">{event.token_side}</td>
                                <td className="px-3 py-2 font-mono text-[10px] text-gray-500">{event.asset_id.slice(0, 12)}...</td>
                                <td className="px-3 py-2">
                                  <details>
                                    <summary className="cursor-pointer text-gray-400 hover:text-gray-700">查看</summary>
                                    <pre className="mt-1 max-w-[560px] whitespace-pre-wrap break-all rounded bg-gray-50 p-2 text-[10px] text-gray-500">{event.raw_json}</pre>
                                  </details>
                                </td>
                              </tr>
                            )})
                          ) : (
                            <tr>
                              <td colSpan={5} className="px-3 py-10 text-center text-gray-400">
                                {loadingEvents ? '正在加载事件...' : eventTypeFilter === 'all' ? '暂无事件' : '当前类型暂无事件'}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="px-4 py-16 text-center text-sm text-gray-500">请选择一个录制 session</div>
            )}
          </section>
        </div>
      </div>
    </PCLayout>
  )
}
