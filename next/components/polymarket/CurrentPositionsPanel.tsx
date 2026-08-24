'use client'

import { useCallback, useEffect, useState } from 'react'
import { Briefcase, ExternalLink, RefreshCw } from 'lucide-react'
import { parsePolymarketPositionLabel } from '@/utils/polymarket-position-label'

type CurrentPosition = {
  asset: string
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
  error?: string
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

  const positions = payload?.positions ?? []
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
          {positions.map((position) => <PositionCard key={position.asset} position={position} />)}
        </div>
      ) : (
        <div className="flex h-24 items-center justify-center px-4 text-center text-xs text-slate-400">
          当前没有大于 0.01 shares 的未结算持仓
        </div>
      )}
    </section>
  )
}

function Metric({ label, value, valueClassName = 'text-slate-900' }: { label: string; value: string; valueClassName?: string }) {
  return <div><div className="text-[9px] text-slate-400">{label}</div><div className={`mt-0.5 text-xs font-semibold ${valueClassName}`}>{value}</div></div>
}

function PositionMetric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 text-[10px] text-slate-400"><div>{label}</div><div className="mt-1 truncate font-semibold tabular-nums text-slate-700" title={value}>{value}</div></div>
}

function PositionCard({ position }: { position: CurrentPosition }) {
  const label = parsePolymarketPositionLabel(position.title)
  const outcome = position.outcome.trim().toUpperCase() || '--'
  const outcomeIsNo = outcome === 'NO'
  const pnlClassName = position.cashPnl > 0 ? 'text-emerald-700' : position.cashPnl < 0 ? 'text-rose-700' : 'text-slate-600'

  return (
    <a
      href={positionHref(position)}
      target="_blank"
      rel="noreferrer"
      title={position.title}
      aria-label={`${position.title}，持仓方向 ${outcome}`}
      className="group block rounded-lg border border-slate-200 bg-slate-50/60 p-3 transition hover:border-teal-300 hover:bg-teal-50/40 hover:shadow-sm"
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        {label.isTemperatureMarket ? (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-slate-950">{label.city}</div>
              <div className="mt-0.5 truncate text-[10px] text-slate-400">{label.dateLabel || '天气温度市场'}</div>
            </div>
            <span className="shrink-0 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-sm font-bold tabular-nums text-sky-800">
              {label.temperatureBucket}
            </span>
            <OutcomeBadge outcome={outcome} isNo={outcomeIsNo} />
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <div className="line-clamp-2 min-h-9 flex-1 text-xs font-semibold leading-[18px] text-slate-900">{position.title}</div>
            <OutcomeBadge outcome={outcome} isNo={outcomeIsNo} />
          </div>
        )}
        <ExternalLink className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-300 transition group-hover:text-teal-600" />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-200/80 pt-2.5 sm:grid-cols-4">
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
    </a>
  )
}

function OutcomeBadge({ outcome, isNo }: { outcome: string; isNo: boolean }) {
  return (
    <span className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-extrabold tracking-wide ${isNo ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
      {outcome}
    </span>
  )
}
