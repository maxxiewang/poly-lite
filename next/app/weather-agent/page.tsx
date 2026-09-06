'use client'

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { cities } from '@/app/weatherlist/cities'
import { PCLayout } from '@/components/layout/PCLayout'
import { EvidenceFacts, ResearchAudit } from '@/components/weather-agent/ResearchAudit'
import type { WeatherAgentAudit, WeatherAgentFailureAudit, WeatherAgentTask, WeatherAgentModelProfile } from '@/services/weather-agent/weather-agent-client'
import { explainWeatherAgentFailure, explainWeatherAgentFailureDetail, weatherAgentToolLabel, weatherAgentToolStatusLabel } from '@/services/weather-agent/failure-explainer'

import { WEATHER_AGENT_STATIONS as STATIONS } from '@/services/weather-agent/stations'

const PAGE_SIZE = 20

const CITY_NAME_BY_STATION = new Map(
  cities.flatMap((city) => city.airportCode
    ? [[city.airportCode.toUpperCase(), city.nameCn] as const]
    : []),
)

function stationLabel(code: string) {
  const cityName = CITY_NAME_BY_STATION.get(code.toUpperCase())
  return cityName ? `${cityName} ${code}` : code
}

type TasksResponse = { success: boolean; mode?: string; tasks?: WeatherAgentTask[]; error?: string }
type SubmitResponse = { success: boolean; mode?: string; task?: WeatherAgentTask; error?: string }
type AuditResponse = { success: boolean; audit?: WeatherAgentAudit; error?: string }
type FailureAuditResponse = { success: boolean; audit?: WeatherAgentFailureAudit; error?: string }

function formatTime(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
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
  return 'bg-gray-100 text-gray-500'
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`
}

export default function WeatherAgentPage() {
  const [station, setStation] = useState('ZBAA')
  const [threshold, setThreshold] = useState('29')
  const [tasks, setTasks] = useState<WeatherAgentTask[]>([])
  const [page, setPage] = useState(0)
  const [mode, setMode] = useState('shadow')
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [audit, setAudit] = useState<WeatherAgentAudit | null>(null)
  const [failureAudit, setFailureAudit] = useState<WeatherAgentFailureAudit | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState<WeatherAgentModelProfile | null>(null)
  const submissionLock = useRef(false)
  const [auditLoading, setAuditLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadTasks = useCallback(async (pageToLoad = page) => {
    try {
      const offset = pageToLoad * PAGE_SIZE
      const response = await fetch(`/api/weather-agent/tasks?limit=${PAGE_SIZE}&offset=${offset}`, { cache: 'no-store' })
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
        const failed = selectedTask?.status === 'FAILED'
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

  const summary = useMemo(() => {
    const completed = tasks.filter((task) => task.status === 'COMPLETED')
    const failed = tasks.filter((task) => task.status === 'FAILED')
    const directional = completed.filter((task) => task.decision === 'YES' || task.decision === 'NO')
    const wait = completed.filter((task) => task.decision === 'WAIT')
    const durations = completed.flatMap((task) => {
      if (!task.started_at || !task.completed_at) return []
      return [(new Date(task.completed_at).getTime() - new Date(task.started_at).getTime()) / 1000]
    }).filter((value) => Number.isFinite(value) && value >= 0)
    return {
      total: tasks.length,
      running: tasks.filter((task) => task.status === 'QUEUED' || task.status === 'RUNNING').length,
      completed: completed.length,
      failed: failed.length,
      directional: directional.length,
      wait: wait.length,
      releaseRate: completed.length ? directional.length / completed.length : 0,
      averageDuration: durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
    }
  }, [tasks])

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
      const requestId = `nextjs-${station.toLowerCase()}-${Date.now()}-gt${String(thresholdC).replace('.', '_')}-${crypto.randomUUID().slice(0, 8)}`
      const response = await fetch('/api/weather-agent/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_id: requestId, station, threshold_c: thresholdC, model_profile: profile }),
      })
      const payload = await response.json() as SubmitResponse
      if (!response.ok || !payload.success || !payload.task) throw new Error(payload.error || '提交失败')
      setMode(payload.mode || 'shadow')
      setSelectedTaskId(payload.task.task_id)
      setPage(0)
      await loadTasks(0)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '提交失败')
    } finally {
      submissionLock.current = false
      setSubmitting(null)
    }
  }

  return (
    <PCLayout>
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-950">Weather Agent 审计台</h1>
            <p className="mt-0.5 text-sm text-slate-600">严格阈值天气判断、运行状态和决策证据。天气结论与下单保持分离。</p>
          </div>
          <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-medium text-violet-700">{mode.toUpperCase()}</span>
        </div>

        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900 sm:text-sm">
          当前为 shadow 观察模式：真实取数、真实调用模型、保存完整审计，但不会触发下单。YES仅表示本站当日最高有效METAR严格超过阈值。
        </div>

        <form onSubmit={(event) => void submit(event, 'flash')} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm md:grid-cols-[1fr_1fr_auto] md:items-end">
          <label className="space-y-0.5 text-xs font-medium text-slate-600">
            机场
            <select value={station} onChange={(event) => setStation(event.target.value)} className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-950">
              {STATIONS.map((code) => <option key={code} value={code}>{stationLabel(code)}</option>)}
            </select>
          </label>
          <label className="space-y-0.5 text-xs font-medium text-slate-600">
            严格大于阈值（℃）
            <input value={threshold} onChange={(event) => setThreshold(event.target.value)} inputMode="decimal" className="block w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-950" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={submitting !== null} title="DeepSeek V4 Flash · 官方直连" className="flex-1 whitespace-nowrap rounded-lg bg-slate-950 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">
              {submitting === 'flash' ? '提交中…' : 'Flash 分析'}
            </button>
            <button type="button" onClick={(event) => void submit(event, 'tencent_pro')} disabled={submitting !== null} title="DeepSeek V4 Pro · 腾讯 Token Plan 企业版" className="flex-1 whitespace-nowrap rounded-lg bg-violet-700 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">
              {submitting === 'tencent_pro' ? '提交中…' : 'Pro 分析 · 腾讯'}
            </button>
          </div>
        </form>

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

        <section className="grid grid-cols-3 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm sm:grid-cols-6">
          {[
            ['最近任务', summary.total],
            ['执行中', summary.running],
            ['已完成', summary.completed],
            ['方向发布', summary.directional],
            ['WAIT', summary.wait],
            ['失败', summary.failed],
          ].map(([label, value]) => (
            <div key={label} className="border-b border-r border-slate-100 px-3 py-2.5 last:border-r-0 sm:border-b-0">
              <div className="text-xs text-slate-500">{label}</div>
              <div className="mt-0.5 text-lg font-semibold leading-5 text-slate-950">{value}</div>
            </div>
          ))}
        </section>

        <section className="flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm shadow-sm">
          <h2 className="font-semibold text-slate-950">运行能力</h2>
          <div><span className="text-slate-500">方向发布率：</span><span className="font-medium">{percent(summary.releaseRate)}</span></div>
          <div><span className="text-slate-500">平均耗时：</span><span className="font-medium">{summary.averageDuration === null ? '—' : `${summary.averageDuration.toFixed(1)} 秒`}</span></div>
          <div className="min-w-64 flex-1 text-xs text-slate-500">准确率须等日终METAR核验，不以发布率代替。</div>
          <button type="button" onClick={() => void loadTasks()} className="ml-auto text-sm font-medium text-sky-700">刷新</button>
        </section>

        <div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4"><h2 className="font-semibold text-slate-950">任务记录</h2><span className="text-xs text-slate-500">第 {page + 1} 页 · 每页 20 条</span></div>
            {loading ? <div className="p-5 text-sm text-slate-500">正在读取…</div> : tasks.length === 0 ? <div className="p-5 text-sm text-slate-500">尚无任务</div> : (
              <div className="divide-y divide-slate-100">
                {tasks.map((task) => (
                  <button key={task.task_id} type="button" onClick={() => setSelectedTaskId(task.task_id)} className={`block w-full px-5 py-4 text-left hover:bg-slate-50 ${selectedTaskId === task.task_id ? 'bg-sky-50' : ''}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-950">{stationLabel(task.station)} &gt; {task.threshold_c}℃</span>
                      <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs text-violet-700">{task.model_profile === 'tencent_pro' ? 'Pro · 腾讯' : 'Flash'}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusClass(task.status)}`}>{task.status}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${decisionClass(task.decision)}`}>{task.decision ?? '—'}</span>
                      {task.confidence && <span className="text-xs text-slate-500">{task.confidence}</span>}
                    </div>
                    <div className="mt-1 line-clamp-2 text-sm text-slate-600">{task.reason || task.error?.message || '等待Agent执行'}</div>
                    <div className="mt-2 text-xs text-slate-400">{formatTime(task.created_at)} · {task.request_id}</div>
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
              <button type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0 || loading} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40">上一页</button>
              <span className="text-xs text-slate-500">本页 {tasks.length} 条</span>
              <button type="button" onClick={() => setPage((current) => current + 1)} disabled={tasks.length < PAGE_SIZE || loading} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40">下一页</button>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold text-slate-950">决策审计</h2>
            {!selectedTask ? <p className="mt-4 text-sm text-slate-500">选择左侧任务查看。</p> : (
              <div className="mt-4 space-y-5 text-sm">
                <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
                  <div><div className="text-xs text-slate-500">任务</div><div className="font-medium">{stationLabel(selectedTask.station)} &gt; {selectedTask.threshold_c}℃</div></div>
                  <div><div className="text-xs text-slate-500">分析通道</div><div>{selectedTask.model_profile === 'tencent_pro' ? 'DeepSeek V4 Pro · 腾讯' : 'Flash · 原直连通道'}</div></div>
                  <div><div className="text-xs text-slate-500">状态</div><div className="font-medium">{selectedTask.status}</div></div>
                  <div><div className="text-xs text-slate-500">开始</div><div>{formatTime(selectedTask.started_at)}</div></div>
                  <div><div className="text-xs text-slate-500">完成</div><div>{formatTime(selectedTask.completed_at)}</div></div>
                </div>
                {selectedTask.status === 'FAILED' && <div className="rounded-lg bg-rose-50 p-3 text-rose-700">{selectedTask.error?.code}: {selectedTask.error?.message}</div>}
                {(selectedTask.status === 'QUEUED' || selectedTask.status === 'RUNNING') && <div className="rounded-lg bg-blue-50 p-3 text-blue-700">Agent正在工作，页面每5秒更新任务状态。</div>}
                {auditLoading && <div className="text-slate-500">正在读取完整审计…</div>}
                {audit && <AuditDetails audit={audit} />}
                {failureAudit && <FailureAuditDetails audit={failureAudit} />}
              </div>
            )}
          </section>
        </div>
      </div>
    </PCLayout>
  )
}

function FailureAuditDetails({ audit }: { audit: WeatherAgentFailureAudit }) {
  const diagnosis = explainWeatherAgentFailure(audit)
  return (
    <>
      <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-800">
        <div className="flex flex-wrap items-center gap-2"><div className="font-medium">{diagnosis.categoryLabel}</div><span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-medium">{diagnosis.stageLabel}</span></div>
        <p className="mt-2 text-sm font-medium leading-5">{diagnosis.headline}</p>
        <p className="mt-1 text-xs leading-5">{diagnosis.explanation}</p>
        <div className="mt-2 rounded bg-white/60 px-2 py-1.5 text-xs leading-5"><span className="font-medium">建议检查：</span>{diagnosis.recovery}</div>
        <div className="mt-3 border-t border-rose-200 pt-2 text-xs text-rose-700">原始阶段：{audit.failed_stage || '未知'} · 原始错误类型：{audit.error_type}{audit.failure_code ? ` · 原始失败代码：${audit.failure_code}` : ''}</div>
        {audit.failure_details.length > 0 && (
          <ul className="mt-2 space-y-2 text-xs">
            {audit.failure_details.map((detail) => <li key={detail} className="rounded bg-white/50 px-2 py-1.5"><div>{explainWeatherAgentFailureDetail(detail) ?? '审计原始诊断如下。'}</div><div className="mt-0.5 break-words font-mono text-[11px] text-rose-700">原始：{detail}</div></li>)}
          </ul>
        )}
        {audit.failure_details.length === 0 && <div className="mt-2 text-xs">此记录未保存详细错误，无法仅凭错误类型确定原因。历史记录不会自动补全。</div>}
        <div className="mt-1 text-xs">冻结时已保存 {audit.final_evidence_ids.length} 条证据，不会将失败映射为NO。</div>
      </div>
      <div>
        <div className="text-xs font-medium uppercase tracking-wide text-slate-500">工具执行记录</div>
        {audit.tool_calls.length === 0 ? <p className="mt-2 text-slate-400">失败前没有工具调用记录。</p> : (
          <div className="mt-2 space-y-2">
            {audit.tool_calls.map((call) => (
              <div key={call.call_id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2"><span className="font-medium text-slate-800">{weatherAgentToolLabel(call.tool_name)}</span><span className="text-xs text-slate-500">{weatherAgentToolStatusLabel(call.status)} · {call.status}</span></div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400">{call.tool_name}</div>
                <div className="mt-1 text-xs text-slate-500">新增证据 {call.added_evidence_ids.length} 条{call.error_type ? ` · 原始错误：${call.error_type}` : ''}</div>
                {call.error_details?.map((detail, index) => <div key={index} className="mt-1 break-words text-xs text-rose-700">{explainWeatherAgentFailureDetail(detail) ?? detail}<div className="mt-0.5 font-mono text-[11px] text-rose-500">原始：{detail}</div></div>)}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

function AuditDetails({ audit }: { audit: WeatherAgentAudit }) {
  return (
    <>
      <div>
        <div className="text-xs font-medium uppercase tracking-wide text-slate-500">最终判断</div>
        <div className="mt-1 text-base font-semibold text-slate-950">{audit.answer ?? 'WAIT'} · {audit.predictability}</div>
        <p className="mt-2 leading-6 text-slate-700">{audit.decision_reason}</p>
        <p className="mt-2 text-xs text-slate-500">发布校验：{audit.publication_reason}</p>
      </div>
      <ResearchAudit audit={audit} />
      <EvidenceList title="支持证据" items={audit.supporting_evidence} empty="没有被最终判断引用的支持证据" />
      <EvidenceList title="反方证据" items={audit.counter_evidence} empty="没有被最终判断引用的反方证据" />
      <TextList title="继续观察" items={audit.watch_conditions} />
      <TextList title="结论失效条件" items={audit.invalidation_conditions} />
      {audit.publication_failures.length > 0 && <TextList title="未通过的发布门槛" items={audit.publication_failures} tone="rose" />}
      <div className="rounded-lg border border-slate-200 p-3 text-xs leading-5 text-slate-500">
        <div>当地日期：{audit.local_date} · 冻结：{formatTime(audit.as_of)}</div>
        <div>模型：{audit.model_name} · 耗时：{audit.duration_seconds.toFixed(1)}秒</div>
        <div>站点策略：{audit.station_policy_version}</div>
        <div>CaseFile：{audit.case_file_version}</div>
        <div>裁决策略：{audit.decision_strategy_version}</div>
        <div>结算状态：{audit.settlement_status}</div>
      </div>
    </>
  )
}

function EvidenceList({ title, items, empty }: { title: string; items: WeatherAgentAudit['supporting_evidence']; empty: string }) {
  return (
    <div>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</div>
      {items.length === 0 ? <p className="mt-2 text-slate-400">{empty}</p> : (
        <div className="mt-2 space-y-2">
          {items.map((item) => <div key={item.evidence_id} className="rounded-lg border border-slate-200 p-3"><div className="text-xs text-slate-500">{item.source_group} · {item.role}</div><p className="mt-1 leading-5 text-slate-700">{item.summary}</p><EvidenceFacts item={item} /></div>)}
        </div>
      )}
    </div>
  )
}

function TextList({ title, items, tone = 'slate' }: { title: string; items: string[]; tone?: 'slate' | 'rose' }) {
  if (items.length === 0) return null
  return <div><div className={`text-xs font-medium uppercase tracking-wide ${tone === 'rose' ? 'text-rose-600' : 'text-slate-500'}`}>{title}</div><ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700">{items.map((item) => <li key={item}>{item}</li>)}</ul></div>
}
