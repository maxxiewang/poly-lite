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
}

type Payload = { success: boolean; controls?: Control[]; error?: string }

export function StrategyControlPanel({ compact = false }: { compact?: boolean }) {
  const [controls, setControls] = useState<Control[]>([])
  const [loading, setLoading] = useState(true)
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/crypto-strategies/controls', { cache: 'no-store' })
      const body = await response.json() as Payload
      if (!response.ok || !body.success || !body.controls) throw new Error(body.error || '无法读取策略开关')
      setControls(body.controls)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取策略开关')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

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

  return (
    <section className={`${compact ? 'mt-3' : 'mt-5'} border border-border bg-surface`} aria-labelledby="strategy-control-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-muted px-4 py-3">
        <div><h2 id="strategy-control-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">策略启停</h2><p className="mt-1 text-[10px] text-subtle-foreground">Worker 常驻；热路径只读内存，控制状态最长约 1 秒同步。</p></div>
        <button type="button" onClick={() => void load()} disabled={loading || changing} className="inline-flex items-center gap-1.5 border border-border px-2.5 py-1.5 text-xs text-muted-foreground disabled:opacity-50"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />刷新</button>
      </div>
      {error ? <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"><AlertTriangle size={14} />{error}</div> : null}
      <div className="flex flex-wrap gap-2 border-b border-border-muted px-4 py-2.5">
        {groups.map((group) => {
          const members = controls.filter((item) => item.group === group.key)
          const allRunning = members.length > 0 && members.every((item) => item.state === 'running')
          return <button key={group.key} type="button" disabled={changing || !members.length} onClick={() => void change(members, allRunning ? 'paused' : 'running')} className="inline-flex items-center gap-1.5 border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground disabled:opacity-50">{allRunning ? <Pause size={13} /> : <Play size={13} />}{allRunning ? `暂停${group.name}` : `启用${group.name}`}</button>
        })}
      </div>
      <div className={compact ? 'divide-y divide-border-muted' : 'grid divide-y divide-border-muted lg:grid-cols-2 lg:divide-y-0'}>
        {controls.map((control) => <div key={control.key} className="flex items-center justify-between gap-3 border-border-muted px-4 py-3 lg:border-b">
          <div className="min-w-0"><div className="truncate text-sm font-medium text-foreground">{control.name}</div><div className="mt-0.5 truncate font-mono text-[10px] text-subtle-foreground">{control.rule} · v{control.version}</div></div>
          <button type="button" disabled={changing} onClick={() => void change([control], control.state === 'running' ? 'paused' : 'running')} className={`inline-flex shrink-0 items-center gap-1.5 border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${control.state === 'running' ? 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400' : 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400'}`}>{control.state === 'running' ? <Pause size={13} /> : <Play size={13} />}{control.state === 'running' ? '运行中' : '已暂停'}</button>
        </div>)}
      </div>
    </section>
  )
}
