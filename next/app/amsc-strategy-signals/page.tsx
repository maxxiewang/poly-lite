'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Database, RefreshCw, Wifi, WifiOff } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

type RuntimeStatus = {
  enabled: boolean
  connected: boolean
  startedAt: string | null
  lastConnectedAt: string | null
  lastMessageAt: string | null
  lastError: string | null
  reconnectCount: number
  bufferedEventCount: number
  updatedAt: string
}

type Connection = {
  id: number
  strategyCodesJson: string
  ticketRequestedAt: string
  connectedAt: string | null
  closedAt: string | null
  status: string
  receivedCount: number
  savedCount: number
  invalidJsonCount: number
  error: string | null
}

type SignalEvent = {
  id: number
  connectionId: number
  eventType: string | null
  topic: string | null
  cursor: string | null
  strategyCode: string | null
  rawJson: string
  receivedAt: string
}

type ApiResponse = {
  success: boolean
  runtime?: RuntimeStatus | null
  connections?: Connection[]
  events?: SignalEvent[]
  error?: string
}

const strategyCodes = ['STRATEGY_80', 'STRATEGY_81', 'STRATEGY_82', 'STRATEGY_83', 'STRATEGY_84']

function formatTime(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function formatJson(value: string) {
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

export default function AmscStrategySignalsPage() {
  const [strategyCode, setStrategyCode] = useState('')
  const [eventType, setEventType] = useState('')
  const [data, setData] = useState<ApiResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setError(null)
      const query = new URLSearchParams({ limit: '100' })
      if (strategyCode) query.set('strategyCode', strategyCode)
      if (eventType) query.set('eventType', eventType)
      const response = await fetch(`/api/amsc-strategy-signals?${query.toString()}`, { cache: 'no-store' })
      const result = await response.json() as ApiResponse
      if (!response.ok || !result.success) throw new Error(result.error || '读取归档失败')
      setData(result)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '读取归档失败')
    } finally {
      setLoading(false)
    }
  }, [eventType, strategyCode])

  useEffect(() => {
    setLoading(true)
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => window.clearInterval(timer)
  }, [load])

  const runtime = data?.runtime
  const events = data?.events ?? []

  return (
    <PCLayout>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">策略信号归档</h1>
            <p className="mt-1 text-sm text-gray-500">AMSC WSS 全量原始消息，只读查看；页面每 5 秒自动刷新。</p>
          </div>
          <button onClick={() => { setLoading(true); void load() }} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-gray-300 text-sm text-gray-700 hover:bg-gray-50">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />刷新
          </button>
        </div>

        {error && <div className="mb-5 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"><AlertCircle className="w-4 h-4" />{error}</div>}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
          <section className="rounded-xl border border-gray-200 bg-white p-4 md:col-span-2">
            <div className="flex items-center justify-between text-sm text-gray-500"><span>采集器状态</span>{runtime?.connected ? <Wifi className="w-5 h-5 text-emerald-600" /> : <WifiOff className="w-5 h-5 text-gray-400" />}</div>
            <p className={`mt-2 text-xl font-semibold ${runtime?.connected ? 'text-emerald-700' : 'text-gray-700'}`}>{runtime ? (runtime.connected ? '已连接' : '未连接') : '暂无状态'}</p>
            <p className="mt-1 text-xs text-gray-500">最近消息：{formatTime(runtime?.lastMessageAt ?? null)}</p>
          </section>
          <section className="rounded-xl border border-gray-200 bg-white p-4"><p className="text-sm text-gray-500">重连次数</p><p className="mt-2 text-2xl font-semibold text-gray-900">{runtime?.reconnectCount ?? '—'}</p><p className="mt-1 text-xs text-gray-500">缓冲：{runtime?.bufferedEventCount ?? '—'}</p></section>
          <section className="rounded-xl border border-gray-200 bg-white p-4"><p className="text-sm text-gray-500">最近连接</p><p className="mt-2 text-sm font-medium text-gray-900">{formatTime(runtime?.lastConnectedAt ?? null)}</p><p className="mt-1 text-xs text-red-600 truncate" title={runtime?.lastError ?? ''}>{runtime?.lastError || '无错误'}</p></section>
        </div>

        <section className="rounded-xl border border-gray-200 bg-white overflow-hidden">
          <div className="p-4 border-b border-gray-200 flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-800"><Database className="w-4 h-4 text-teal-600" />最近事件（{events.length}）</div>
            <select value={strategyCode} onChange={(event) => setStrategyCode(event.target.value)} className="ml-auto rounded-md border border-gray-300 px-2 py-1.5 text-sm text-gray-700">
              <option value="">全部策略</option>
              {strategyCodes.map((code) => <option key={code} value={code}>{code}</option>)}
            </select>
            <select value={eventType} onChange={(event) => setEventType(event.target.value)} className="rounded-md border border-gray-300 px-2 py-1.5 text-sm text-gray-700">
              <option value="">全部类型</option><option value="snapshot">snapshot</option><option value="strategy_signal">strategy_signal</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-500"><tr><th className="px-4 py-3 font-medium">接收时间</th><th className="px-4 py-3 font-medium">类型</th><th className="px-4 py-3 font-medium">策略</th><th className="px-4 py-3 font-medium">Topic / Cursor</th><th className="px-4 py-3 font-medium">原始消息</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {events.map((event) => <tr key={event.id} className="align-top text-gray-700">
                  <td className="px-4 py-3 whitespace-nowrap text-xs">{formatTime(event.receivedAt)}</td>
                  <td className="px-4 py-3">{event.eventType || <span className="text-amber-700">未解析</span>}</td>
                  <td className="px-4 py-3 font-medium">{event.strategyCode || '—'}</td>
                  <td className="px-4 py-3 text-xs"><div>{event.topic || '—'}</div><div className="mt-1 text-gray-400 break-all">{event.cursor || ''}</div></td>
                  <td className="px-4 py-3 min-w-[250px]"><details><summary className="cursor-pointer text-teal-700 hover:text-teal-800">查看 JSON</summary><pre className="mt-2 max-w-xl overflow-auto rounded bg-gray-950 p-3 text-xs leading-5 text-gray-100">{formatJson(event.rawJson)}</pre></details></td>
                </tr>)}
                {!loading && events.length === 0 && <tr><td colSpan={5} className="px-4 py-12 text-center text-gray-400">暂无归档事件。请确认采集器已启动并成功连接。</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-6 rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-gray-800">最近连接记录</h2>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            {(data?.connections ?? []).map((connection) => <div key={connection.id} className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 text-xs text-gray-600"><div className="flex justify-between gap-2"><span className="font-medium text-gray-800">#{connection.id} · {connection.status}</span><span>{formatTime(connection.ticketRequestedAt)}</span></div><div className="mt-1">保存 {connection.savedCount} / 收到 {connection.receivedCount}，未解析 {connection.invalidJsonCount}</div>{connection.error && <div className="mt-1 text-red-600 truncate" title={connection.error}>{connection.error}</div>}</div>)}
            {!data?.connections?.length && <p className="text-sm text-gray-400">暂无连接记录。</p>}
          </div>
        </section>
      </div>
    </PCLayout>
  )
}
