'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Pause, Play, RefreshCw, ShieldAlert } from 'lucide-react'

type RuntimeStatus = 'confirmed' | 'syncing' | 'starting' | 'degraded' | 'failed' | 'stopping' | 'offline' | 'unknown' | 'duplicate' | 'misconfigured'
type StrategyState = 'running' | 'paused'

type Control = {
  key: string
  group: 'crypto_15m' | 'crypto_hourly'
  name: string
  rule: string
  desiredState: StrategyState
  version: number
  changedBy: string | null
  reason: string | null
  runtime: {
    status: RuntimeStatus
    acknowledged: boolean
    workerId: string
    instanceId: string | null
    pid: number | null
    lifecycle: string | null
    effectiveState: StrategyState | null
    observedVersion: number | null
    heartbeatAt: string | null
    heartbeatAgeSeconds: number | null
    lastError: string | null
    activeInstances: number
  }
}

type Payload = { success: boolean; controls?: Control[]; writeEnabled?: boolean; error?: string }

const NORMAL_REFRESH_MS = 30_000
const PENDING_REFRESH_MS = 3_000

const runtimeLabels: Record<Exclude<RuntimeStatus, 'confirmed'>, string> = {
  syncing: '控制变更同步中',
  starting: 'Worker 启动中，尚未放行',
  degraded: '控制链路异常，已禁止新单',
  failed: 'Worker 启动或运行失败',
  stopping: 'Worker 正在停止',
  offline: 'Worker 心跳超时',
  unknown: '没有 Worker 确认记录',
  duplicate: '检测到重复 Worker，已禁止新单',
  misconfigured: '策略由错误的 Worker 上报',
}

function stateView(control: Control, statusAvailable: boolean) {
  if (!statusAvailable) {
    return {
      label: '未确认',
      detail: '状态读取失败，页面数据不可作为实盘依据',
      tone: 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300',
      dot: 'bg-rose-600',
    }
  }
  if (control.runtime.status === 'confirmed' && control.runtime.effectiveState === 'running') {
    return {
      label: '已启用',
      detail: '内存门禁允许新信号下单',
      tone: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
      dot: 'bg-emerald-600',
    }
  }
  if (control.runtime.status === 'confirmed' && control.runtime.effectiveState === 'paused') {
    return {
      label: '已停用',
      detail: '内存门禁已阻止新信号下单',
      tone: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300',
      dot: 'bg-slate-500',
    }
  }
  const danger = ['degraded', 'failed', 'offline', 'duplicate', 'misconfigured'].includes(control.runtime.status)
  return {
    label: '未确认',
    detail: runtimeLabels[control.runtime.status as Exclude<RuntimeStatus, 'confirmed'>],
    tone: danger
      ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300'
      : 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300',
    dot: danger ? 'bg-rose-600' : 'bg-sky-600',
  }
}

export function StrategyControlPanel({ compact = false }: { compact?: boolean }) {
  const [controls, setControls] = useState<Control[]>([])
  const [loading, setLoading] = useState(true)
  const [changing, setChanging] = useState(false)
  const [statusAvailable, setStatusAvailable] = useState(false)
  const [writeEnabled, setWriteEnabled] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState<{ keys: string[]; state: StrategyState; startedAt: number } | null>(null)
  const loadInFlightRef = useRef(false)

  const load = useCallback(async (silent = false) => {
    if (loadInFlightRef.current) return
    loadInFlightRef.current = true
    if (!silent) setLoading(true)
    try {
      const response = await fetch('/api/crypto-strategies/controls', { cache: 'no-store' })
      const body = await response.json() as Payload
      if (!response.ok || !body.success || !body.controls) throw new Error(body.error || '无法读取策略控制状态')
      setControls(body.controls)
      setStatusAvailable(true)
      setWriteEnabled(body.writeEnabled === true)
      setLoadError(null)
    } catch (cause) {
      setStatusAvailable(false)
      setWriteEnabled(false)
      setLoadError(cause instanceof Error ? cause.message : '无法读取策略控制状态')
      setNotice(null)
    } finally {
      loadInFlightRef.current = false
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let disposed = false

    const clearScheduledRefresh = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }
    const scheduleRefresh = () => {
      if (disposed || document.hidden) return
      clearScheduledRefresh()
      timer = setTimeout(() => {
        timer = null
        void (async () => {
          await load(true)
          scheduleRefresh()
        })()
      }, pending ? PENDING_REFRESH_MS : NORMAL_REFRESH_MS)
    }
    const onVisibilityChange = () => {
      clearScheduledRefresh()
      if (!document.hidden) {
        void load(true)
        scheduleRefresh()
      }
    }

    scheduleRefresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      disposed = true
      clearScheduledRefresh()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [load, pending])

  useEffect(() => {
    if (!pending) return
    const targets = controls.filter((control) => pending.keys.includes(control.key))
    if (targets.length !== pending.keys.length) return
    if (targets.every((control) => control.desiredState === pending.state
      && control.runtime.status === 'confirmed' && control.runtime.effectiveState === pending.state)) {
      setNotice(`${pending.state === 'paused' ? '停用' : '启用'}已由全部对应 Worker 确认生效。`)
      setActionError(null)
      setPending(null)
      return
    }
    const abnormal = targets.find((control) => ['degraded', 'failed', 'offline', 'duplicate', 'misconfigured'].includes(control.runtime.status))
    if (abnormal) {
      setActionError(`${abnormal.name} 未能确认${pending.state === 'paused' ? '停用' : '启用'}：${runtimeLabels[abnormal.runtime.status as Exclude<RuntimeStatus, 'confirmed'>]}`)
      setNotice(null)
      setPending(null)
      return
    }
    if (Date.now() - pending.startedAt > 20_000) {
      setActionError(`${pending.state === 'paused' ? '停用' : '启用'}指令已经保存，但 Worker 在 20 秒内没有确认。请按未生效处理并检查 Worker。`)
      setNotice(null)
      setPending(null)
    }
  }, [controls, pending])

  const change = useCallback(async (targets: Control[], nextState: StrategyState) => {
    if (!targets.length || changing || !writeEnabled) return
    const action = nextState === 'paused' ? '停用' : '启用'
    if (!window.confirm(`${action}策略：${targets.map((item) => item.name).join('、')}？\n\n页面只有收到 Worker 内存状态和版本确认后，才会显示操作生效。已提交交易所的请求不会被撤回。`)) return
    const storedOperator = window.localStorage.getItem('strategy-control-operator')?.trim() || ''
    const changedBy = storedOperator || window.prompt('请输入操作人')?.trim() || ''
    if (!changedBy) return
    window.localStorage.setItem('strategy-control-operator', changedBy)
    const reason = window.prompt(`请输入${action}原因`)?.trim() || ''
    if (!reason) return
    setChanging(true)
    setNotice(null)
    setActionError(null)
    try {
      const response = await fetch('/api/crypto-strategies/controls', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strategyKeys: targets.map((item) => item.key),
          state: nextState,
          changedBy,
          reason,
          expectedVersions: Object.fromEntries(targets.map((item) => [item.key, item.version])),
        }),
      })
      const body = await response.json() as Payload
      if (!response.ok || !body.success || !body.controls) throw new Error(body.error || `${action}指令保存失败`)
      setControls(body.controls)
      setNotice(`${action}指令已保存，正在等待对应 Worker 确认；“未确认”期间不能视为操作已经生效。`)
      setPending({ keys: targets.map((item) => item.key), state: nextState, startedAt: Date.now() })
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : `${action}指令保存失败`)
    } finally {
      setChanging(false)
    }
  }, [changing, writeEnabled])

  const summary = useMemo(() => ({
    running: statusAvailable ? controls.filter((item) => item.runtime.status === 'confirmed' && item.runtime.effectiveState === 'running').length : 0,
    paused: statusAvailable ? controls.filter((item) => item.runtime.status === 'confirmed' && item.runtime.effectiveState === 'paused').length : 0,
    abnormal: statusAvailable ? controls.filter((item) => item.runtime.status !== 'confirmed').length : controls.length,
  }), [controls, statusAvailable])

  const error = actionError ?? loadError

  const groups = [
    { key: 'crypto_15m', name: '全部 15m' },
    { key: 'crypto_hourly', name: '全部 Hourly' },
  ] as const

  return (
    <section className={`${compact ? 'mt-3' : 'mt-5'} overflow-hidden border border-border bg-surface`} aria-labelledby="strategy-control-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-muted px-4 py-3">
        <div>
          <h2 id="strategy-control-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">策略实盘控制</h2>
          <p className="mt-1 text-[10px] text-subtle-foreground">状态表示当前实际门禁；前台常态每 30 秒刷新，启停确认期间每 3 秒刷新。</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-3 font-mono text-[10px] md:flex"><span className="text-emerald-700 dark:text-emerald-400">启用 {summary.running}</span><span className="text-slate-600 dark:text-slate-300">停用 {summary.paused}</span><span className={summary.abnormal ? 'text-rose-700 dark:text-rose-400' : 'text-subtle-foreground'}>未确认 {summary.abnormal}</span></div>
          <button type="button" onClick={() => void load()} disabled={loading || changing} className="inline-flex items-center gap-1.5 border border-border px-2.5 py-1.5 text-xs text-muted-foreground disabled:opacity-50"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />刷新</button>
        </div>
      </div>

      {error ? <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"><ShieldAlert size={14} />控制状态异常：{error}</div> : null}
      {notice ? <div className="flex items-center gap-2 border-b border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300"><AlertTriangle size={14} />{notice}</div> : null}
      {statusAvailable && !writeEnabled ? <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><ShieldAlert size={14} />控制写入未启用：当前为只读状态，页面不会发送启停指令。</div> : null}

      <div className="flex flex-wrap gap-3 border-b border-border-muted bg-surface-muted/50 px-4 py-3">
        {groups.map((group) => {
          const members = controls.filter((item) => item.group === group.key)
          const runningMembers = members.filter((item) => item.desiredState === 'running')
          const pausedMembers = members.filter((item) => item.desiredState === 'paused')
          const canEnable = statusAvailable && pausedMembers.every((item) => item.runtime.status === 'confirmed' && item.runtime.effectiveState === 'paused')
          return <div key={group.key} className="inline-flex shadow-sm">
            <button type="button" disabled={!writeEnabled || changing || !runningMembers.length} title={!writeEnabled ? '控制写入未启用' : undefined} onClick={() => void change(runningMembers, 'paused')} className="inline-flex items-center gap-1.5 border border-rose-200 bg-surface px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-35 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/30"><Pause size={13} />停用{group.name}</button>
            <button type="button" disabled={!writeEnabled || changing || !pausedMembers.length || !canEnable} title={!writeEnabled ? '控制写入未启用' : !canEnable ? '有策略尚未确认安全停用，禁止批量启用' : undefined} onClick={() => void change(pausedMembers, 'running')} className="inline-flex items-center gap-1.5 border border-l-0 border-emerald-200 bg-surface px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-35 dark:border-emerald-900 dark:text-emerald-400 dark:hover:bg-emerald-950/30"><Play size={13} />启用{group.name}</button>
          </div>
        })}
      </div>

      <div className={compact ? 'divide-y divide-border-muted' : 'grid lg:grid-cols-2'}>
        {controls.map((control) => {
          const view = stateView(control, statusAvailable)
          const wantsEnable = control.desiredState === 'paused'
          const canEnable = statusAvailable && control.runtime.status === 'confirmed' && control.runtime.effectiveState === 'paused'
          const heartbeat = control.runtime.heartbeatAgeSeconds == null ? '无心跳' : `${control.runtime.heartbeatAgeSeconds}s 前`
          return <article key={control.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-b border-border-muted px-4 py-4 lg:[&:nth-child(odd)]:border-r">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground">{control.name}</h3>
                <span className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] font-semibold ${view.tone}`}><span className={`h-1.5 w-1.5 rounded-full ${view.dot}`} />{view.label}</span>
              </div>
              <p className="mt-1 font-mono text-[10px] text-subtle-foreground">{control.rule}</p>
              <p className="mt-2 text-[11px] font-medium text-muted-foreground">{view.detail}</p>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[9px] text-subtle-foreground">
                <span>目标 {control.desiredState === 'running' ? '启用' : '停用'} v{control.version}</span>
                <span>内存 {control.runtime.effectiveState == null ? '未知' : control.runtime.effectiveState === 'running' ? '启用' : '停用'} v{control.runtime.observedVersion ?? '—'}</span>
                <span>{control.runtime.workerId} · PID {control.runtime.pid ?? '—'} · {heartbeat}</span>
              </div>
              {control.runtime.lastError ? <p className="mt-1 truncate text-[10px] text-rose-700 dark:text-rose-400" title={control.runtime.lastError}>{control.runtime.lastError}</p> : null}
            </div>
            <div className="flex items-center">
              <button type="button" disabled={!writeEnabled || changing || (wantsEnable && !canEnable)} title={!writeEnabled ? '控制写入未启用' : wantsEnable && !canEnable ? '必须先由 Worker 确认内存门禁已经停用' : undefined} onClick={() => void change([control], control.desiredState === 'running' ? 'paused' : 'running')} className={`inline-flex min-w-[88px] items-center justify-center gap-1.5 border bg-surface px-3 py-2 text-xs font-semibold shadow-sm disabled:cursor-not-allowed disabled:opacity-35 ${control.desiredState === 'running' ? 'border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400 dark:hover:bg-rose-950/30' : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/30'}`}>{control.desiredState === 'running' ? <><Pause size={14} />停用策略</> : canEnable ? <><Play size={14} />启用策略</> : <><RefreshCw size={14} className="animate-spin" />等待确认</>}</button>
            </div>
          </article>
        })}
        {!loading && controls.length === 0 ? <div className="col-span-2 px-4 py-10 text-center text-sm text-muted-foreground"><CheckCircle2 size={18} className="mx-auto mb-2" />暂无已注册策略。</div> : null}
      </div>
    </section>
  )
}
