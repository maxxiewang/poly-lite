'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Pause, Play, RefreshCw } from 'lucide-react'

type Control = {
  key: string
  group: 'crypto_15m' | 'crypto_hourly'
  name: string
  rule: string
  state: 'running' | 'paused'
  version: number
  runtime: {
    status: 'confirmed' | 'syncing' | 'starting' | 'degraded' | 'failed' | 'stopping' | 'offline' | 'unknown' | 'duplicate'
    acknowledged: boolean
    workerId: string
    instanceId: string | null
    pid: number | null
    lifecycle: string | null
    effectiveState: 'running' | 'paused' | null
    observedVersion: number | null
    heartbeatAt: string | null
    heartbeatAgeSeconds: number | null
    lastError: string | null
    activeInstances: number
  }
}

type Payload = { success: boolean; controls?: Control[]; error?: string }

export function StrategyControlPanel({ compact = false }: { compact?: boolean }) {
  const [controls, setControls] = useState<Control[]>([])
  const [loading, setLoading] = useState(true)
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const response = await fetch('/api/crypto-strategies/controls', { cache: 'no-store' })
      const body = await response.json() as Payload
      if (!response.ok || !body.success || !body.controls) throw new Error(body.error || '无法读取策略开关')
      setControls(body.controls)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取策略开关')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => { void load(true) }, 5_000)
    return () => clearInterval(timer)
  }, [load])

  const change = useCallback(async (targets: Control[], state: Control['state']) => {
    if (!targets.length || changing) return
    const action = state === 'paused' ? '暂停' : '启用'
    if (!window.confirm(`${action} ${targets.map((item) => item.name).join('、')}？\n\n状态最长约 1 秒同步到 Worker；已提交到交易所的请求不会被撤回。`)) return
    const storedOperator = window.localStorage.getItem('strategy-control-operator')?.trim() || ''
    const changedBy = storedOperator || window.prompt('请输入操作人')?.trim() || ''
    if (!changedBy) return
    window.localStorage.setItem('strategy-control-operator', changedBy)
    const reason = window.prompt(`请输入${action}原因`)?.trim() || ''
    if (!reason) return
    setChanging(true)
    try {
      const response = await fetch('/api/crypto-strategies/controls', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategyKeys: targets.map((item) => item.key), state, changedBy, reason }),
      })
      const body = await response.json() as Payload
      if (!response.ok || !body.success || !body.controls) throw new Error(body.error || `${action}失败`)
      setControls(body.controls)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${action}失败`)
    } finally {
      setChanging(false)
    }
  }, [changing])

  const groups = [
    { key: 'crypto_15m', name: '全部 15m' },
    { key: 'crypto_hourly', name: '全部 Hourly' },
  ] as const

  const runtimePresentation = (control: Control) => {
    if (control.runtime.status === 'confirmed') return {
      label: control.runtime.effectiveState === 'running' ? 'Worker 已确认运行' : 'Worker 已确认暂停',
      tone: control.runtime.effectiveState === 'running' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400',
    }
    return ({
      syncing: { label: '正在同步到 Worker', tone: 'text-sky-700 dark:text-sky-400' },
      starting: { label: 'Worker 正在启动', tone: 'text-sky-700 dark:text-sky-400' },
      degraded: { label: 'Worker 异常 · 已关闭下单', tone: 'text-rose-700 dark:text-rose-400' },
      failed: { label: 'Worker 启动/运行失败', tone: 'text-rose-700 dark:text-rose-400' },
      stopping: { label: 'Worker 正在停止', tone: 'text-amber-700 dark:text-amber-400' },
      offline: { label: 'Worker 心跳超时', tone: 'text-rose-700 dark:text-rose-400' },
      unknown: { label: '尚无 Worker 确认', tone: 'text-subtle-foreground' },
      duplicate: { label: `检测到 ${control.runtime.activeInstances} 个 Worker 实例`, tone: 'text-rose-700 dark:text-rose-400' },
    } as const)[control.runtime.status]
  }

  return (
    <section className={`${compact ? 'mt-3' : 'mt-5'} border border-border bg-surface`} aria-labelledby="strategy-control-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-muted px-4 py-3">
        <div><h2 id="strategy-control-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">策略启停与 Worker 确认</h2><p className="mt-1 text-[10px] text-subtle-foreground">只有期望状态、内存状态、版本和 Worker 心跳全部一致时才显示“已确认”。</p></div>
        <button type="button" onClick={() => void load()} disabled={loading || changing} className="inline-flex items-center gap-1.5 border border-border px-2.5 py-1.5 text-xs text-muted-foreground disabled:opacity-50"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />刷新</button>
      </div>
      {error ? <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"><AlertTriangle size={14} />{error}</div> : null}
      <div className="flex flex-wrap gap-2 border-b border-border-muted px-4 py-2.5">
        {groups.map((group) => {
          const members = controls.filter((item) => item.group === group.key)
          const runningMembers = members.filter((item) => item.state === 'running')
          const pausedMembers = members.filter((item) => item.state === 'paused')
          const canEnable = members.filter((item) => item.state === 'paused')
            .every((item) => item.runtime.status === 'confirmed' && item.runtime.effectiveState === 'paused')
          return <div key={group.key} className="inline-flex">
            <button type="button" disabled={changing || !runningMembers.length} onClick={() => void change(members, 'paused')} className="inline-flex items-center gap-1.5 border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 disabled:opacity-40 dark:border-rose-900 dark:text-rose-400"><Pause size={13} />暂停{group.name}</button>
            <button type="button" disabled={changing || !pausedMembers.length || !canEnable} title={!canEnable ? '组内有 Worker 未确认安全暂停，禁止批量启用' : undefined} onClick={() => void change(members, 'running')} className="inline-flex items-center gap-1.5 border border-l-0 border-emerald-200 px-2.5 py-1.5 text-xs font-medium text-emerald-700 disabled:cursor-not-allowed disabled:opacity-40 dark:border-emerald-900 dark:text-emerald-400"><Play size={13} />启用{group.name}</button>
          </div>
        })}
      </div>
      <div className={compact ? 'divide-y divide-border-muted' : 'grid divide-y divide-border-muted lg:grid-cols-2 lg:divide-y-0'}>
        {controls.map((control) => {
          const runtime = runtimePresentation(control)
          const enabling = control.state === 'paused'
          const canEnable = control.runtime.status === 'confirmed' && control.runtime.effectiveState === 'paused'
          return <div key={control.key} className="flex items-center justify-between gap-3 border-border-muted px-4 py-3 lg:border-b">
            <div className="min-w-0"><div className="truncate text-sm font-medium text-foreground">{control.name}</div><div className="mt-0.5 truncate font-mono text-[10px] text-subtle-foreground">{control.rule} · 期望 {control.state === 'running' ? '运行' : '暂停'} v{control.version}</div><div className={`mt-1 flex items-center gap-1.5 text-[10px] font-medium ${runtime.tone}`} title={control.runtime.lastError || control.runtime.heartbeatAt || undefined}><span className="inline-block h-1.5 w-1.5 rounded-full bg-current" />{runtime.label}{control.runtime.heartbeatAgeSeconds != null ? ` · ${control.runtime.heartbeatAgeSeconds}s` : ''}</div></div>
            <button type="button" disabled={changing || (enabling && !canEnable)} title={enabling && !canEnable ? 'Worker 未确认安全暂停，禁止启用' : undefined} onClick={() => void change([control], control.state === 'running' ? 'paused' : 'running')} className={`inline-flex shrink-0 items-center gap-1.5 border px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${control.state === 'running' ? 'border-rose-300 text-rose-700 dark:border-rose-800 dark:text-rose-400' : 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'}`}>{control.state === 'running' ? <Pause size={13} /> : <Play size={13} />}{control.state === 'running' ? '暂停' : '启用'}</button>
          </div>
        })}
      </div>
    </section>
  )
}
