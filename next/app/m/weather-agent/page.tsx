'use client'

import { ResearchAudit } from '@/components/weather-agent/ResearchAudit'

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { cities } from '@/app/weatherlist/cities'
import type { WeatherAgentAudit, WeatherAgentFailureAudit, WeatherAgentModelProfile, WeatherAgentTask } from '@/services/weather-agent/weather-agent-client'
import { explainWeatherAgentFailure, explainWeatherAgentFailureDetail, weatherAgentToolLabel, weatherAgentToolStatusLabel } from '@/services/weather-agent/failure-explainer'
import { WEATHER_AGENT_STATIONS as STATIONS } from '@/services/weather-agent/stations'

const PAGE_SIZE = 20

const CITY_NAME_BY_STATION = new Map(
  cities.flatMap((city) => city.airportCode
    ? [[city.airportCode.toUpperCase(), city.nameCn] as const]
    : []),
)

type TasksResponse = { success: boolean; mode?: string; tasks?: WeatherAgentTask[]; error?: string }
type SubmitResponse = { success: boolean; mode?: string; task?: WeatherAgentTask; error?: string }
type AuditResponse = { success: boolean; audit?: WeatherAgentAudit; error?: string }
type FailureAuditResponse = { success: boolean; audit?: WeatherAgentFailureAudit; error?: string }

function stationLabel(code: string) {
  const cityName = CITY_NAME_BY_STATION.get(code.toUpperCase())
  return cityName ? `${cityName} ${code}` : code
}

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
}

function statusClass(status: WeatherAgentTask['status']) {
  if (status === 'COMPLETED') return 'bg-emerald-100 text-emerald-700'
  if (status === 'FAILED') return 'bg-rose-100 text-rose-700'
  if (status === 'RUNNING') return 'bg-blue-100 text-blue-700'
  return 'bg-amber-100 text-amber-700'
}

function decisionClass(decision: WeatherAgentTask['decision']) {
  if (decision === 'YES') return 'bg-orange-100 text-orange-700'
  if (decision === 'NO') return 'bg-sky-100 text-sky-700'
  if (decision === 'WAIT') return 'bg-slate-200 text-slate-700'
  return 'bg-slate-100 text-slate-500'
}

export default function MobileWeatherAgentPage() {
  const [station, setStation] = useState('ZBAA')
  const [threshold, setThreshold] = useState('29')
  const [tasks, setTasks] = useState<WeatherAgentTask[]>([])
  const [page, setPage] = useState(0)
  const [mode, setMode] = useState('shadow')
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [audit, setAudit] = useState<WeatherAgentAudit | null>(null)
  const [failureAudit, setFailureAudit] = useState<WeatherAgentFailureAudit | null>(null)
  const [loading, setLoading] = useState(true)
  const [auditLoading, setAuditLoading] = useState(false)
  const [submitting, setSubmitting] = useState<WeatherAgentModelProfile | null>(null)
  const [error, setError] = useState<string | null>(null)
  const submissionLock = useRef(false)

  const loadTasks = useCallback(async (pageToLoad = page) => {
    try {
      const response = await fetch(`/api/weather-agent/tasks?limit=${PAGE_SIZE}&offset=${pageToLoad * PAGE_SIZE}`, { cache: 'no-store' })
      const payload = await response.json() as TasksResponse
      if (!response.ok || !payload.success || !payload.tasks) throw new Error(payload.error || '无法读取任务')
      setTasks(payload.tasks)
      setMode(payload.mode || 'shadow')
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '无法读取任务')
    } finally {
      setLoading(false)
    }
  }, [page])

  useEffect(() => {
    void loadTasks()
    const timer = window.setInterval(() => { void loadTasks() }, 5_000)
    return () => window.clearInterval(timer)
  }, [loadTasks])

  const selectedTask = tasks.find((task) => task.task_id === selectedTaskId) ?? null

  useEffect(() => {
    if (!selectedTaskId || (selectedTask?.status !== 'COMPLETED' && selectedTask?.status !== 'FAILED')) {
      setAudit(null)
      setFailureAudit(null)
      return
    }
    let cancelled = false
    const loadAudit = async () => {
      setAuditLoading(true)
      try {
        const failed = selectedTask.status === 'FAILED'
        const suffix = failed ? 'failure-audit' : 'audit'
        const response = await fetch(`/api/weather-agent/tasks/${encodeURIComponent(selectedTaskId)}/${suffix}`, { cache: 'no-store' })
        if (failed) {
          const payload = await response.json() as FailureAuditResponse
          if (!response.ok || !payload.success || !payload.audit) throw new Error(payload.error || '无法读取失败审计')
          if (!cancelled) {
            setAudit(null)
            setFailureAudit(payload.audit)
          }
        } else {
          const payload = await response.json() as AuditResponse
          if (!response.ok || !payload.success || !payload.audit) throw new Error(payload.error || '无法读取审计')
          if (!cancelled) {
            setFailureAudit(null)
            setAudit(payload.audit)
          }
        }
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : '无法读取审计')
      } finally {
        if (!cancelled) setAuditLoading(false)
      }
    }
    void loadAudit()
    return () => { cancelled = true }
  }, [selectedTask?.status, selectedTaskId])

  const summary = useMemo(() => ({
    running: tasks.filter((task) => task.status === 'QUEUED' || task.status === 'RUNNING').length,
    completed: tasks.filter((task) => task.status === 'COMPLETED').length,
    failed: tasks.filter((task) => task.status === 'FAILED').length,
  }), [tasks])

  const submit = async (event: FormEvent, profile: WeatherAgentModelProfile) => {
    event.preventDefault()
    if (submissionLock.current) return
    const thresholdC = Number(threshold)
    if (!Number.isFinite(thresholdC)) {
      setError('请输入有效阈值')
      return
    }
    submissionLock.current = true
    setSubmitting(profile)
    setError(null)
    try {
      const requestId = `nextjs-mobile-${station.toLowerCase()}-${Date.now()}-gt${String(thresholdC).replace('.', '_')}-${crypto.randomUUID().slice(0, 8)}`
      const response = await fetch('/api/weather-agent/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: requestId, station, threshold_c: thresholdC, model_profile: profile }),
      })
      const payload = await response.json() as SubmitResponse
      if (!response.ok || !payload.success || !payload.task) throw new Error(payload.error || '提交失败')
      setMode(payload.mode || 'shadow')
      setPage(0)
      setSelectedTaskId(payload.task.task_id)
      await loadTasks(0)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '提交失败')
    } finally {
      submissionLock.current = false
      setSubmitting(null)
    }
  }

  return (
    <div className="min-h-full bg-slate-50 pb-3">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div><h1 className="text-base font-semibold text-slate-950">Weather Agent</h1><p className="mt-0.5 text-xs text-slate-500">天气判断与决策审计</p></div>
          <span className="rounded-full bg-violet-100 px-2 py-1 text-[11px] font-medium text-violet-700">{mode.toUpperCase()}</span>
        </div>
      </header>

      <div className="space-y-3 px-3 py-3">
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">当前为 shadow 观察模式：保存天气审计，不会触发下单。</p>
        <form onSubmit={(event) => void submit(event, 'flash')} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-medium text-slate-600">机场<select value={station} onChange={(event) => setStation(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-950">{STATIONS.map((code) => <option key={code} value={code}>{stationLabel(code)}</option>)}</select></label>
            <label className="text-xs font-medium text-slate-600">严格大于（℃）<input value={threshold} onChange={(event) => setThreshold(event.target.value)} inputMode="decimal" className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-950" /></label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="submit" disabled={submitting !== null} className="rounded-lg bg-slate-950 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">{submitting === 'flash' ? '提交中…' : 'Flash 分析'}</button>
            <button type="button" onClick={(event) => void submit(event, 'tencent_pro')} disabled={submitting !== null} className="rounded-lg bg-violet-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">{submitting === 'tencent_pro' ? '提交中…' : 'Pro 分析'}</button>
          </div>
        </form>

        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}

        <section className="grid grid-cols-3 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {[["执行中", summary.running], ["已完成", summary.completed], ["失败", summary.failed]].map(([label, value]) => <div key={String(label)} className="border-r border-slate-100 px-3 py-2.5 text-center last:border-r-0"><div className="text-[11px] text-slate-500">{label}</div><div className="mt-0.5 text-lg font-semibold text-slate-950">{value}</div></div>)}
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-3"><h2 className="font-semibold text-slate-950">任务记录</h2><div className="flex items-center gap-2"><span className="text-xs text-slate-500">第 {page + 1} 页 · 20 条</span><button type="button" onClick={() => void loadTasks()} className="text-xs font-medium text-sky-700">刷新</button></div></div>
          {loading ? <p className="p-4 text-sm text-slate-500">正在读取…</p> : tasks.length === 0 ? <p className="p-4 text-sm text-slate-500">本页没有任务</p> : <div className="divide-y divide-slate-100">{tasks.map((task) => <button key={task.task_id} type="button" onClick={() => setSelectedTaskId(task.task_id)} className={`block w-full px-3 py-3 text-left ${selectedTaskId === task.task_id ? 'bg-sky-50' : 'active:bg-slate-50'}`}><div className="flex flex-wrap items-center gap-1.5"><span className="font-medium text-slate-950">{stationLabel(task.station)} &gt; {task.threshold_c}℃</span><span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${statusClass(task.status)}`}>{task.status}</span><span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${decisionClass(task.decision)}`}>{task.decision ?? '—'}</span></div><p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-600">{task.reason || task.error?.message || '等待 Agent 执行'}</p><p className="mt-1 text-[11px] text-slate-400">{formatTime(task.created_at)}</p></button>)}</div>}
          <div className="flex items-center justify-between border-t border-slate-200 px-3 py-3"><button type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0 || loading} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40">上一页</button><span className="text-xs text-slate-500">本页 {tasks.length} 条</span><button type="button" onClick={() => setPage((current) => current + 1)} disabled={tasks.length < PAGE_SIZE || loading} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40">下一页</button></div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <h2 className="font-semibold text-slate-950">决策审计</h2>
          {!selectedTask ? <p className="mt-3 text-sm text-slate-500">选择一条任务查看详情。</p> : <div className="mt-3 space-y-3 text-sm"><div className="rounded-lg bg-slate-50 p-3"><div className="font-medium text-slate-950">{stationLabel(selectedTask.station)} &gt; {selectedTask.threshold_c}℃</div><div className="mt-1 text-xs text-slate-500">{selectedTask.model_profile === 'tencent_pro' ? 'Pro · 腾讯' : 'Flash · 原直连'} · {selectedTask.status}</div><div className="mt-1 text-xs text-slate-500">开始 {formatTime(selectedTask.started_at)} · 完成 {formatTime(selectedTask.completed_at)}</div></div>{selectedTask.status === 'FAILED' && <div className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{selectedTask.error?.code}: {selectedTask.error?.message}</div>}{(selectedTask.status === 'QUEUED' || selectedTask.status === 'RUNNING') && <div className="rounded-lg bg-blue-50 p-3 text-xs text-blue-700">Agent 正在工作，页面每 5 秒刷新状态。</div>}{auditLoading && <p className="text-sm text-slate-500">正在读取审计…</p>}{audit && <><AuditSummary audit={audit} /><ResearchAudit audit={audit} /></>}{failureAudit && <FailureSummary audit={failureAudit} />}</div>}
        </section>
      </div>
    </div>
  )
}

function AuditSummary({ audit }: { audit: WeatherAgentAudit }) {
  return <div className="space-y-2"><div><div className="text-xs text-slate-500">最终判断</div><div className="mt-1 font-semibold text-slate-950">{audit.answer ?? 'WAIT'} · {audit.predictability}</div></div><p className="text-sm leading-6 text-slate-700">{audit.decision_reason}</p><p className="text-xs leading-5 text-slate-500">发布校验：{audit.publication_reason}</p>{audit.publication_failures.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-rose-700">{audit.publication_failures.map((failure) => <li key={failure}>{failure}</li>)}</ul>}</div>
}

function FailureSummary({ audit }: { audit: WeatherAgentFailureAudit }) {
  const diagnosis = explainWeatherAgentFailure(audit)
  return <div className="space-y-3"><div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800"><div className="flex flex-wrap gap-1.5"><span className="font-medium">{diagnosis.categoryLabel}</span><span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium">{diagnosis.stageLabel}</span></div><p className="mt-2 text-sm font-medium">{diagnosis.headline}</p><p className="mt-1 text-xs leading-5">{diagnosis.explanation}</p><p className="mt-2 rounded bg-white/60 px-2 py-1.5 text-xs leading-5"><span className="font-medium">建议检查：</span>{diagnosis.recovery}</p><p className="mt-2 text-[11px] text-rose-700">原始阶段：{audit.failed_stage || '未知'} · 错误类型：{audit.error_type}</p>{audit.failure_details.map((detail) => <div key={detail} className="mt-2 rounded bg-white/50 px-2 py-1.5 text-xs"><div>{explainWeatherAgentFailureDetail(detail) ?? '审计原始诊断如下。'}</div><div className="mt-1 break-words font-mono text-[10px] text-rose-700">原始：{detail}</div></div>)}<p className="mt-2 text-xs">冻结时已保存 {audit.final_evidence_ids.length} 条证据，不会将失败映射为 NO。</p></div><div><div className="text-xs font-medium text-slate-500">工具执行记录</div>{audit.tool_calls.length === 0 ? <p className="mt-2 text-xs text-slate-400">失败前没有工具调用记录。</p> : <div className="mt-2 space-y-2">{audit.tool_calls.map((call) => <div key={call.call_id} className="rounded-lg border border-slate-200 p-2 text-xs"><div className="flex items-center justify-between gap-2"><span className="font-medium text-slate-800">{weatherAgentToolLabel(call.tool_name)}</span><span className="text-slate-500">{weatherAgentToolStatusLabel(call.status)}</span></div><p className="mt-1 text-slate-500">新增证据 {call.added_evidence_ids.length} 条{call.error_type ? ` · ${call.error_type}` : ''}</p>{call.error_details?.map((detail, index) => <p key={`${detail}-${index}`} className="mt-1 break-words text-rose-700">{explainWeatherAgentFailureDetail(detail) ?? detail}</p>)}</div>)}</div>}</div></div>
}
