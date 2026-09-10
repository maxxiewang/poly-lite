'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Briefcase, ExternalLink, Pause, Play, RefreshCw } from 'lucide-react'

type CurrentPosition = {
  asset: string
  conditionId: string
  size: number
  avgPrice: number
  initialValue: number
  currentValue: number
  cashPnl: number
  percentPnl: number
  curPrice: number
  title: string
  slug: string
  eventSlug: string
  outcome: string
  endDate: string | null
  manualIntervention: boolean
}

type ManualIntervention = {
  conditionId: string
  assetId: string
  eventSlug: string
  title: string
  updatedAt: string
}

type PositionsPayload = {
  success: boolean
  updatedAt?: string
  summary?: {
    positionCount: number
    initialValue: number
    currentValue: number
    cashPnl: number
  }
  positions?: CurrentPosition[]
  manualInterventions?: ManualIntervention[]
  error?: string
}

type ManualInterventionTarget = {
  conditionId: string
  assetId: string
  eventSlug: string
  title: string
  manualIntervention: boolean
}

function usd(value: number) {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(value)
}

function price(value: number) {
  return (value * 100).toFixed(1) + '¢'
}

function shares(value: number) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
}

function positionHref(position: CurrentPosition) {
  if (position.eventSlug) return 'https://polymarket.com/event/' + position.eventSlug
  if (position.slug) return 'https://polymarket.com/market/' + position.slug
  return 'https://polymarket.com/portfolio'
}

function manualTarget(position: CurrentPosition): ManualInterventionTarget {
  return {
    conditionId: position.conditionId,
    assetId: position.asset,
    eventSlug: position.eventSlug,
    title: position.title,
    manualIntervention: position.manualIntervention,
  }
}

function Pnl({ value, percent }: { value: number; percent?: number }) {
  const positive = value >= 0
  return (
    <span className={'font-mono tabular-nums ' + (positive ? 'text-teal-700 dark:text-teal-400' : 'text-rose-700 dark:text-rose-400')}>
      {positive ? '+' : ''}{usd(value)}
      {typeof percent === 'number' ? <span className="ml-1 text-[11px]">({positive ? '+' : ''}{percent.toFixed(1)}%)</span> : null}
    </span>
  )
}

export function CurrentPositionsPanel({ compact = false }: { compact?: boolean }) {
  const [payload, setPayload] = useState<PositionsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [switching, setSwitching] = useState<Set<string>>(() => new Set())
  const [polling, setPolling] = useState(false)
  const pollingRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const inFlightRef = useRef(false)

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true)
    else setLoading(true)
    try {
      const response = await fetch('/api/polymarket/positions', { cache: 'no-store' })
      const next = (await response.json()) as PositionsPayload
      if (!response.ok || !next.success) throw new Error(next.error || '无法加载当前持仓')
      setPayload(next)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法加载当前持仓')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  const poll = useCallback(async () => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    try {
      const response = await fetch('/api/polymarket/positions', { cache: 'no-store' })
      const next = (await response.json()) as PositionsPayload
      if (!response.ok || !next.success) throw new Error(next.error || '无法加载当前持仓')
      setPayload(next)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法加载当前持仓')
    } finally {
      inFlightRef.current = false
    }
  }, [])

  const startPolling = useCallback(() => {
    if (pollingRef.current) return
    pollingRef.current = true
    setPolling(true)
    void poll()
    timerRef.current = setInterval(() => {
      void poll()
    }, 10_000)
  }, [poll])

  const stopPolling = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    pollingRef.current = false
    setPolling(false)
  }, [])

  useEffect(() => {
    void load()
    return () => {
      if (timerRef.current !== null) clearInterval(timerRef.current)
    }
  }, [load])

  const toggleManualIntervention = useCallback(async (position: ManualInterventionTarget) => {
    if (switching.has(position.conditionId)) return
    setSwitching((current) => new Set(current).add(position.conditionId))
    try {
      const response = await fetch('/api/polymarket/positions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conditionId: position.conditionId,
          assetId: position.assetId,
          eventSlug: position.eventSlug,
          title: position.title,
          enabled: !position.manualIntervention,
        }),
      })
      const result = (await response.json()) as { success: boolean; enabled?: boolean; error?: string }
      if (!response.ok || !result.success || typeof result.enabled !== 'boolean') {
        throw new Error(result.error || '人工接管状态更新失败')
      }
      setPayload((current) => current ? {
        ...current,
        positions: current.positions?.map((item) => item.conditionId === position.conditionId
          ? { ...item, manualIntervention: result.enabled! }
          : item),
        manualInterventions: result.enabled
          ? [
              {
                conditionId: position.conditionId,
                assetId: position.assetId,
                eventSlug: position.eventSlug,
                title: position.title,
                updatedAt: new Date().toISOString(),
              },
              ...(current.manualInterventions ?? []).filter((item) => item.conditionId !== position.conditionId),
            ]
          : (current.manualInterventions ?? []).filter((item) => item.conditionId !== position.conditionId),
      } : current)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '人工接管状态更新失败')
    } finally {
      setSwitching((current) => {
        const next = new Set(current)
        next.delete(position.conditionId)
        return next
      })
    }
  }, [switching])

  const positions = payload?.positions ?? []
  const detachedInterventions = (payload?.manualInterventions ?? []).filter((control) => (
    !positions.some((position) => position.conditionId === control.conditionId)
  ))
  const summary = payload?.summary

  return (
    <section className={'border border-border bg-surface ' + (compact ? '' : 'mt-5')} aria-label="当前持仓">
      <div className={'flex items-start justify-between gap-3 border-b border-border-muted px-3 py-2.5 ' + (compact ? 'flex-col' : 'sm:flex-row sm:items-center')}>
        <div className="flex min-w-0 items-center gap-2">
          <Briefcase className="size-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-foreground">当前持仓</h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">Polymarket 未结算仓位 · {polling ? '每 10 秒自动刷新' : '仅手动刷新'}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading || refreshing}
            className="inline-flex shrink-0 items-center gap-1.5 border border-border px-2 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-teal-700 dark:hover:border-teal-400 hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={'size-3 ' + (loading || refreshing ? 'animate-spin' : '')} aria-hidden="true" />
            刷新
          </button>
          {!compact ? (
            <button
              type="button"
              onClick={() => (polling ? stopPolling() : startPolling())}
              className={'inline-flex shrink-0 items-center gap-1.5 border px-2 py-1.5 text-[11px] font-medium transition-colors ' + (polling
                ? 'border-teal-700 dark:border-teal-400 text-teal-800 dark:text-teal-400'
                : 'border-border text-muted-foreground hover:border-teal-700 dark:hover:border-teal-400 hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-400')}
            >
              {polling ? <Pause className="size-3" aria-hidden="true" /> : <Play className="size-3" aria-hidden="true" />}
              {polling ? '暂停' : '开始'}
            </button>
          ) : null}
        </div>
      </div>

      {summary ? (
        <div className={'grid border-b border-border-muted ' + (compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')}>
          <Metric label="仓位" value={summary.positionCount + ' 笔'} />
          <Metric label="初始成本" value={usd(summary.initialValue)} />
          <Metric label="当前估值" value={usd(summary.currentValue)} />
          <Metric label="未实现盈亏" value={(summary.cashPnl >= 0 ? '+' : '') + usd(summary.cashPnl)} pnl={summary.cashPnl} />
        </div>
      ) : null}

      {error ? <div className="border-b border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-800 dark:text-rose-400">持仓更新失败：{error}{payload ? '；暂时显示上次数据。' : ''}</div> : null}

      {loading && !payload ? (
        <div className="px-3 py-8 text-center text-xs text-muted-foreground">正在读取当前持仓…</div>
      ) : error && !payload ? (
        <div className="px-3 py-8 text-center text-xs text-muted-foreground">暂时无法读取持仓，请点击刷新重试</div>
      ) : positions.length === 0 ? (
        <div className="px-3 py-8 text-center text-xs text-muted-foreground">暂无未结算持仓</div>
      ) : compact ? (
        <div className="divide-y divide-border-muted">
          {positions.map((position) => (
            <CompactPositionRow
              key={position.asset}
              position={position}
              updating={switching.has(position.conditionId)}
              onToggle={toggleManualIntervention}
            />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-xs">
            <thead className="bg-surface-muted text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">市场 / 方向</th>
                <th className="px-3 py-2 text-right font-medium">份额</th>
                <th className="px-3 py-2 text-right font-medium">成本均价</th>
                <th className="px-3 py-2 text-right font-medium">当前价格</th>
                <th className="px-3 py-2 text-right font-medium">当前估值</th>
                <th className="px-3 py-2 text-right font-medium">未实现盈亏</th>
                <th className="px-3 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-muted">
              {positions.map((position) => (
                <DesktopPositionRow
                  key={position.asset}
                  position={position}
                  updating={switching.has(position.conditionId)}
                  onToggle={toggleManualIntervention}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detachedInterventions.length > 0 ? (
        <div className="border-t border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/40">
          <div className="px-3 py-2 text-[10px] font-medium uppercase tracking-[0.08em] text-amber-800 dark:text-amber-400">人工接管、当前无持仓</div>
          <div className="divide-y divide-amber-100 dark:divide-amber-900">
            {detachedInterventions.map((item) => (
              <div key={item.assetId} className="flex items-center justify-between gap-3 px-3 py-2 text-[11px]">
                <span className="truncate text-muted-foreground">{item.title}</span>
                <ManualControl
                  target={{ ...item, manualIntervention: true }}
                  updating={switching.has(item.conditionId)}
                  onToggle={toggleManualIntervention}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  )
}

function Metric({ label, value, pnl }: { label: string; value: string; pnl?: number }) {
  const pnlClass = typeof pnl === 'number' ? (pnl >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-700 dark:text-rose-400') : 'text-foreground'
  return (
    <div className="border-r border-border-muted px-3 py-2 even:border-r-0 last:border-r-0 sm:even:border-r sm:last:border-r-0">
      <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</div>
      <div className={'mt-0.5 font-mono text-xs tabular-nums ' + pnlClass}>{value}</div>
    </div>
  )
}

function PositionTitle({ position }: { position: CurrentPosition }) {
  const href = positionHref(position)
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">{position.outcome}</span>
        {position.manualIntervention ? <span className="text-[10px] text-amber-700 dark:text-amber-400">人工接管</span> : null}
      </div>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex max-w-full items-center gap-1 font-medium text-foreground hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-400">
          <span className="truncate">{position.title}</span><ExternalLink className="size-3 shrink-0" aria-hidden="true" />
        </a>
      ) : <div className="mt-0.5 truncate font-medium text-foreground">{position.title}</div>}
    </div>
  )
}

function ManualControl({ target, updating, onToggle }: { target: ManualInterventionTarget; updating: boolean; onToggle: (position: ManualInterventionTarget) => Promise<void> }) {
  const isManual = target.manualIntervention
  return (
    <button
      type="button"
      onClick={() => void onToggle(target)}
      disabled={updating}
      className={'inline-flex items-center gap-1 border px-2 py-1 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50 ' + (isManual ? 'border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40' : 'border-border text-muted-foreground hover:border-teal-700 dark:hover:border-teal-400 hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-400')}
    >
      {isManual ? <Play className="size-3" aria-hidden="true" /> : <Pause className="size-3" aria-hidden="true" />}
      {isManual ? '恢复自动' : '人工接管'}
    </button>
  )
}

function DesktopPositionRow({ position, updating, onToggle }: { position: CurrentPosition; updating: boolean; onToggle: (position: ManualInterventionTarget) => Promise<void> }) {
  return (
    <tr className="align-middle hover:bg-surface-muted/70 dark:hover:bg-slate-800/60">
      <td className="max-w-[340px] px-3 py-2"><PositionTitle position={position} /></td>
      <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">{shares(position.size)}</td>
      <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">{price(position.avgPrice)}</td>
      <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">{price(position.curPrice)}</td>
      <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">{usd(position.currentValue)}</td>
      <td className="px-3 py-2 text-right"><Pnl value={position.cashPnl} percent={position.percentPnl} /></td>
      <td className="px-3 py-2 text-right"><ManualControl target={manualTarget(position)} updating={updating} onToggle={onToggle} /></td>
    </tr>
  )
}

function CompactPositionRow({ position, updating, onToggle }: { position: CurrentPosition; updating: boolean; onToggle: (position: ManualInterventionTarget) => Promise<void> }) {
  return (
    <article className="px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <PositionTitle position={position} />
        <ManualControl target={manualTarget(position)} updating={updating} onToggle={onToggle} />
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2 font-mono text-[10px] tabular-nums text-muted-foreground">
        <span><b className="block font-sans font-medium text-muted-foreground">份额</b>{shares(position.size)}</span>
        <span><b className="block font-sans font-medium text-muted-foreground">均价</b>{price(position.avgPrice)}</span>
        <span><b className="block font-sans font-medium text-muted-foreground">现价</b>{price(position.curPrice)}</span>
        <span><b className="block font-sans font-medium text-muted-foreground">盈亏</b><Pnl value={position.cashPnl} percent={position.percentPnl} /></span>
      </div>
    </article>
  )
}
