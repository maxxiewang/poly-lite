'use client'

import { useCallback, useEffect, useState } from 'react'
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

type ManualIntervention = {
  conditionId: string
  assetId: string
  eventSlug: string
  title: string
  updatedAt: string
}

type ManualInterventionTarget = {
  conditionId: string
  assetId: string
  eventSlug: string
  title: string
  manualIntervention: boolean
}

function usd(value: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value)
}

function price(value: number) {
  return `${(value * 100).toFixed(1)}¢`
}

function shares(value: number) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

function positionHref(position: CurrentPosition) {
  if (position.eventSlug) return `https://polymarket.com/event/${position.eventSlug}`
  if (position.slug) return `https://polymarket.com/market/${position.slug}`
  return 'https://polymarket.com/portfolio'
}

export function CurrentPositionsPanel({ compact = false }: { compact?: boolean }) {
  const [payload, setPayload] = useState<PositionsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [switching, setSwitching] = useState<Set<string>>(() => new Set())

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true)
    else setLoading(true)
    try {
      const response = await fetch('/api/polymarket/positions', { cache: 'no-store' })
      const next = await response.json() as PositionsPayload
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

  useEffect(() => {
    void load()
  }, [load])

  const toggleManualIntervention = useCallback(async (target: ManualInterventionTarget) => {
    if (switching.has(target.conditionId)) return
    setSwitching((current) => new Set(current).add(target.conditionId))
    try {
      const response = await fetch('/api/polymarket/positions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conditionId: target.conditionId,
          assetId: target.assetId,
          eventSlug: target.eventSlug,
          title: target.title,
          enabled: !target.manualIntervention,
        }),
      })
      const result = await response.json() as { success: boolean; enabled?: boolean; error?: string }
      if (!response.ok || !result.success || typeof result.enabled !== 'boolean') {
        throw new Error(result.error || '人工接管状态更新失败')
      }
      setPayload((current) => current ? {
        ...current,
        positions: current.positions?.map((item) => item.conditionId === target.conditionId
          ? { ...item, manualIntervention: result.enabled! }
          : item),
        manualInterventions: result.enabled
          ? [
              {
                conditionId: target.conditionId,
                assetId: target.assetId,
                eventSlug: target.eventSlug,
                title: target.title,
                updatedAt: new Date().toISOString(),
              },
              ...(current.manualInterventions ?? []).filter((item) => item.conditionId !== target.conditionId),
            ]
          : (current.manualInterventions ?? []).filter((item) => item.conditionId !== target.conditionId),
      } : current)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '人工接管状态更新失败')
    } finally {
      setSwitching((current) => {
        const next = new Set(current)
        next.delete(target.conditionId)
        return next
      })
    }
  }, [switching])

  const positions = payload?.positions ?? []
  const detachedInterventions = (payload?.manualInterventions ?? []).filter((control) => (
    !positions.some((position) => position.conditionId === control.conditionId)
  ))
  const summary = payload?.summary
  const pnl = summary?.cashPnl ?? 0
  const pnlTone = pnl > 0 ? 'text-emerald-700' : pnl < 0 ? 'text-rose-700' : 'text-slate-700'

  return (
    <section className={`overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm ${compact ? '' : 'mb-4'}`}>
      <div className={`flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 ${compact ? 'px-3 py-2.5' : 'px-4 py-3'}`}>
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
            <Briefcase className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-950">当前持仓</h2>
              {summary ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">{summary.positionCount}</span> : null}
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">Polymarket 未结算持仓</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {summary ? (
            <div className="flex items-center gap-3 text-right tabular-nums">
              {!compact ? <Metric label="投入" value={usd(summary.initialValue)} /> : null}
              <Metric label="当前价值" value={usd(summary.currentValue)} />
              <Metric label="浮动盈亏" value={usd(pnl)} valueClassName={pnlTone} />
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading || refreshing}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 disabled:opacity-50"
            title="刷新当前持仓"
            aria-label="刷新当前持仓"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="border-b border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          持仓更新失败：{error}{payload ? '；暂时显示上次数据。' : ''}
        </div>
      ) : null}

      {loading && !payload ? (
        <div className="flex h-28 items-center justify-center text-xs text-slate-400">
          <RefreshCw className="mr-2 h-4 w-4 animate-spin" />正在读取当前持仓…
        </div>
      ) : error && !payload ? (
        <div className="flex h-24 items-center justify-center px-4 text-center text-xs text-slate-400">
          暂时无法读取持仓，请点击刷新重试
        </div>
      ) : positions.length ? (
        <div className={`grid grid-cols-1 gap-2 ${compact ? 'p-3' : 'p-4 sm:grid-cols-2 xl:grid-cols-3'}`}>
          {positions.map((position) => <PositionCard
            key={position.asset}
            position={position}
            switching={switching.has(position.conditionId)}
            onToggleManualIntervention={() => toggleManualIntervention({
              conditionId: position.conditionId,
              assetId: position.asset,
              eventSlug: position.eventSlug,
              title: position.title,
              manualIntervention: position.manualIntervention,
            })}
          />)}
        </div>
      ) : (
        <div className="flex h-24 items-center justify-center px-4 text-center text-xs text-slate-400">
          当前没有大于 0.01 shares 的未结算持仓
        </div>
      )}

      {detachedInterventions.length ? <div className="border-t border-amber-200 bg-amber-50/50 px-3 py-2.5">
        <div className="mb-2 text-[10px] font-semibold text-amber-800">已人工托管、当前无持仓</div>
        <div className="flex flex-col gap-1.5">
          {detachedInterventions.map((control) => <div key={control.conditionId} className="flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-white px-2.5 py-2">
            <a href={control.eventSlug ? `https://polymarket.com/event/${control.eventSlug}` : 'https://polymarket.com/portfolio'} target="_blank" rel="noreferrer" className="min-w-0 truncate text-[11px] font-medium text-slate-700 hover:text-teal-700 hover:underline">{control.title || control.eventSlug || control.conditionId}</a>
            <button type="button" disabled={switching.has(control.conditionId)} onClick={() => void toggleManualIntervention({
              conditionId: control.conditionId,
              assetId: control.assetId,
              eventSlug: control.eventSlug,
              title: control.title,
              manualIntervention: true,
            })} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-amber-100 px-2 text-[10px] font-semibold text-amber-800 hover:bg-amber-200 disabled:opacity-50"><Play className="h-3 w-3" />{switching.has(control.conditionId) ? '切换中' : '解除托管'}</button>
          </div>)}
        </div>
      </div> : null}
    </section>
  )
}

function Metric({ label, value, valueClassName = 'text-slate-900' }: { label: string; value: string; valueClassName?: string }) {
  return <div><div className="text-[9px] text-slate-400">{label}</div><div className={`mt-0.5 text-xs font-semibold ${valueClassName}`}>{value}</div></div>
}

function PositionMetric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 text-[10px] text-slate-400"><div>{label}</div><div className="mt-1 truncate font-semibold tabular-nums text-slate-700" title={value}>{value}</div></div>
}

function PositionCard({ position, switching, onToggleManualIntervention }: {
  position: CurrentPosition
  switching: boolean
  onToggleManualIntervention: () => void
}) {
  const outcome = position.outcome.trim().toUpperCase() || '--'
  const pnlClassName = position.cashPnl > 0 ? 'text-emerald-700' : position.cashPnl < 0 ? 'text-rose-700' : 'text-slate-600'

  return (
    <article
      title={position.title}
      className={`rounded-lg border p-2.5 transition ${position.manualIntervention ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200 bg-slate-50/40 hover:border-teal-300 hover:bg-white hover:shadow-sm'}`}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <a
          href={positionHref(position)}
          target="_blank"
          rel="noreferrer"
          aria-label={`${position.title}，持仓方向 ${outcome}`}
          className="group flex min-w-0 flex-1 items-start gap-1.5"
        >
          <span className="min-w-0 break-words text-xs font-semibold leading-[17px] text-slate-900">{position.title}</span>
          <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300 transition group-hover:text-teal-600" />
        </a>
        <button
          type="button"
          onClick={onToggleManualIntervention}
          disabled={switching}
          title={position.manualIntervention ? '解除后恢复程序自动买入与熔断卖出' : '托管后批量程序不再自动买入或熔断卖出'}
          className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[10px] font-semibold transition disabled:opacity-50 ${position.manualIntervention ? 'border-amber-300 bg-amber-100 text-amber-800 hover:bg-amber-200' : 'border-slate-200 bg-white text-slate-600 hover:border-amber-300 hover:text-amber-700'}`}
        >
          {position.manualIntervention ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
          {switching ? '切换中' : position.manualIntervention ? '解除托管' : '人工托管'}
        </button>
      </div>

      {position.manualIntervention ? <div className="mt-1.5 text-[10px] font-medium text-amber-700">批量买入与熔断卖出已停用</div> : null}

      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-slate-200/80 pt-2 sm:grid-cols-4">
        <PositionMetric label="份额" value={shares(position.size)} />
        <PositionMetric label="成本 → 现价" value={`${price(position.avgPrice)} → ${price(position.curPrice)}`} />
        <PositionMetric label="当前价值" value={usd(position.currentValue)} />
        <div className="min-w-0 text-[10px] text-slate-400">
          <div>浮动盈亏</div>
          <div className={`mt-1 truncate font-bold tabular-nums ${pnlClassName}`}>
            {position.cashPnl > 0 ? '+' : ''}{usd(position.cashPnl)} · {position.percentPnl > 0 ? '+' : ''}{position.percentPnl.toFixed(1)}%
          </div>
        </div>
      </div>
    </article>
  )
}
