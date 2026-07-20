'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

type Polling = { activeWindowKey: string | null; activeWindowLabel: string | null; activeWindowCompleted: boolean; lastPollAt: string | null; lastSourceReadingAt: string | null; lastError: string | null; requestCount: number }
type RuntimeStatus = { enabled: boolean; startedAt: string | null; lastHeartbeatAt: string | null; lastError: string | null; details?: { pollingDisabledByConfig?: boolean; polling?: Polling } }
type Poll = { id: number; requested_at: string; responded_at: string | null; latency_ms: number | null; http_status: number | null; source_reading_header: string | null; source_reading_at_hkt: string | null; temperature: number | null; max_temperature: number | null; min_temperature: number | null; raw_hko_row: string | null; error: string | null }
type ReportWindow = { window_key: string; expected_reading_at_hkt: string; source_reading_at_hkt: string | null; detected_at: string }

function time(value: string | null | undefined) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Hong_Kong' }) : '--' }
function age(value: string | null | undefined) { if (!value) return '--'; const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000)); return seconds < 60 ? `${seconds}s 前` : `${Math.floor(seconds / 60)}m 前` }
function temperature(value: number | null | undefined) { return value == null ? '--' : `${value.toFixed(1)}°C` }

export function HkoTemperaturePageClient() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null)
  const [polls, setPolls] = useState<Poll[]>([])
  const [windows, setWindows] = useState<ReportWindow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [statusResponse, pollsResponse] = await Promise.all([fetch('/api/hko-temperature/status', { cache: 'no-store' }), fetch('/api/hko-temperature/polls?limit=100', { cache: 'no-store' })])
      const statusJson = await statusResponse.json() as RuntimeStatus
      const pollsJson = await pollsResponse.json() as { success: boolean; polls?: Poll[]; windows?: ReportWindow[]; error?: string }
      if (!statusResponse.ok || !pollsResponse.ok || !pollsJson.success) throw new Error(pollsJson.error || '无法加载 HKO 温度状态')
      setStatus(statusJson); setPolls(pollsJson.polls ?? []); setWindows(pollsJson.windows ?? [])
    } catch (cause) { setError(cause instanceof Error ? cause.message : '加载失败') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const timer = setInterval(() => void load(), 5_000); return () => clearInterval(timer) }, [load])

  const polling = status?.details?.polling
  const latest = useMemo(() => polls.find((poll) => !poll.error && poll.source_reading_at_hkt) ?? null, [polls])
  const unhealthy = Boolean(status?.lastError || polling?.lastError || (status?.enabled && status.lastHeartbeatAt && Date.now() - new Date(status.lastHeartbeatAt).getTime() > 30_000))
  return <PCLayout><div className="mx-auto max-w-7xl px-5 py-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-semibold text-gray-950">香港 HKO 斩杀</h1><p className="mt-1 text-sm text-gray-500">仅采集香港天文台 HKO 行。每个十分钟报文窗口在 Header 更新时间推进后停止高频轮询。</p></div><button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button></div>
    {error ? <Alert text={error} /> : null}{status?.lastError || polling?.lastError ? <Alert text={status?.lastError || polling?.lastError || ''} /> : null}
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><Stat label="Worker" value={!status?.enabled ? '未运行' : unhealthy ? '异常' : '运行中'} hint={`心跳 ${age(status?.lastHeartbeatAt)}`} tone={unhealthy ? 'red' : status?.enabled ? 'green' : 'gray'} /><Stat label="当前窗口" value={polling?.activeWindowLabel || '--'} hint={polling?.activeWindowCompleted ? '新报文已收到，等待下一窗口' : '正在等待新报文'} tone={polling?.activeWindowCompleted ? 'green' : 'amber'} /><Stat label="最新 HKO 报文" value={latest?.source_reading_at_hkt || '--'} hint={latest?.source_reading_header || '尚无响应'} /><Stat label="最新最高温" value={temperature(latest?.max_temperature)} hint={latest?.max_temperature == null ? '--' : `市场桶 ${Math.floor(latest.max_temperature)}°C`} tone="red" /><Stat label="最新最低温" value={temperature(latest?.min_temperature)} hint={latest?.min_temperature == null ? '--' : `市场桶 ${Math.floor(latest.min_temperature)}°C`} tone="blue" /></section>
    <section className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]"><div className="overflow-hidden rounded-lg border border-gray-200 bg-white"><div className="border-b border-gray-200 px-4 py-3"><h2 className="text-sm font-semibold text-gray-900">HKO 请求记录</h2><p className="mt-1 text-xs text-gray-500">每一次请求均留存。只解析并保存 HKO 站点行，不保存其他站点。</p></div><div className="overflow-x-auto"><table className="min-w-[980px] w-full text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-3 py-2.5 font-medium">请求时间</th><th className="px-3 py-2.5 font-medium">HKO 报文时间</th><th className="px-3 py-2.5 font-medium">当前</th><th className="px-3 py-2.5 font-medium">最高</th><th className="px-3 py-2.5 font-medium">最低</th><th className="px-3 py-2.5 font-medium">耗时 / HTTP</th><th className="px-3 py-2.5 font-medium">HKO 原始行 / 错误</th></tr></thead><tbody className="divide-y divide-gray-100">{polls.map((poll) => <tr key={poll.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{time(poll.requested_at)}</td><td className="whitespace-nowrap px-3 py-2.5 font-medium text-gray-900">{poll.source_reading_at_hkt || '--'}</td><td className="px-3 py-2.5">{temperature(poll.temperature)}</td><td className="px-3 py-2.5 text-rose-700">{temperature(poll.max_temperature)}</td><td className="px-3 py-2.5 text-sky-700">{temperature(poll.min_temperature)}</td><td className="whitespace-nowrap px-3 py-2.5">{poll.latency_ms == null ? '--' : `${poll.latency_ms}ms`} / {poll.http_status ?? '--'}</td><td className={`max-w-[380px] truncate px-3 py-2.5 font-mono text-[11px] ${poll.error ? 'text-red-700' : 'text-gray-500'}`} title={poll.error || poll.raw_hko_row || ''}>{poll.error || poll.raw_hko_row || '--'}</td></tr>)}{!polls.length ? <tr><td colSpan={7} className="px-3 py-12 text-center text-gray-400">尚无 HKO 请求记录</td></tr> : null}</tbody></table></div></div><aside className="rounded-lg border border-gray-200 bg-white"><div className="border-b border-gray-200 px-4 py-3"><h2 className="text-sm font-semibold text-gray-900">已完成报文窗口</h2><p className="mt-1 text-xs text-gray-500">检测到 Header 推进后，本轮停止高频请求。</p></div><div className="divide-y divide-gray-100">{windows.map((window) => <div key={window.window_key} className="px-4 py-3"><div className="font-mono text-sm font-semibold text-gray-900">{window.expected_reading_at_hkt} HKT</div><div className="mt-1 text-xs text-gray-500">收到 {window.source_reading_at_hkt || '--'}</div><div className="mt-1 text-xs text-gray-400">检测 {time(window.detected_at)}</div></div>)}{!windows.length ? <div className="px-4 py-10 text-center text-sm text-gray-400">尚未完成窗口</div> : null}</div></aside></section>
  </div></PCLayout>
}

function Alert({ text }: { text: string }) { return <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{text}</div> }
function Stat({ label, value, hint, tone = 'gray' }: { label: string; value: string; hint: string; tone?: 'gray' | 'green' | 'red' | 'blue' | 'amber' }) { const colors = ({ gray: 'border-gray-200 bg-white', green: 'border-emerald-200 bg-emerald-50', red: 'border-rose-200 bg-rose-50', blue: 'border-sky-200 bg-sky-50', amber: 'border-amber-200 bg-amber-50' } as const)[tone]; return <div className={`rounded-lg border px-4 py-3 ${colors}`}><div className="text-xs text-gray-500">{label}</div><div className="mt-1 text-xl font-semibold text-gray-950">{value}</div><div className="mt-1 text-xs text-gray-500">{hint}</div></div> }
