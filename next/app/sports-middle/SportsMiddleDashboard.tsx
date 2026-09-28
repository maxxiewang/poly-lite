'use client'

import { useCallback, useEffect, useState } from 'react'

type Candidate = { pairId: string; eventSlug: string; kind: string; middle: number;
  legs: [string, string]; marketIds: [string, string]; prices: [number, number]; cappedAllInCost: number }
type Trade = { pairId?: string; status?: string; fills?: [number, number];
  orderIds?: [string | null, string | null]; unwindOrderId?: string | null; reason?: string; modifiedAt: string }
type Dashboard = { success: boolean; workerOnline: boolean; paused: boolean;
  status: { mode: string; updatedAt: string; checkedAt?: string; events?: number;
    logicalPairs?: number; pricedPairs?: number; eligibleCount?: number;
    games?: Array<{ eventSlug: string; title: string; logicalPairs: number }>;
    candidates?: Candidate[]; message?: string } | null;
  recentTrades: Trade[] }

function time(value?: string) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
}

function cents(value: number) { return `${(value * 100).toFixed(2)}¢` }

export default function SportsMiddleDashboard() {
  const [data, setData] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/sports-middle/status', { cache: 'no-store' })
      if (!response.ok) throw new Error(`状态接口 ${response.status}`)
      setData(await response.json() as Dashboard)
      setError(null)
    } catch (caught) { setError(caught instanceof Error ? caught.message : '无法读取体育策略状态') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => { void refresh() }, 10_000)
    return () => clearInterval(timer)
  }, [refresh])

  const status = data?.status
  const mode = !data?.workerOnline ? '离线' : data.paused ? '已暂停' : status?.mode === 'scanning' ? '扫描中' : '异常'
  const color = mode === '扫描中' ? 'text-teal-700 dark:text-teal-400' : mode === '已暂停' ? 'text-amber-700 dark:text-amber-400' : 'text-red-700 dark:text-red-400'

  return <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
    <div className="mb-7 flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-widest text-teal-700 dark:text-teal-400">POLYMARKET / SPORTS</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight md:text-3xl">体育 Middle 实盘状态</h1>
        <p className="mt-2 text-sm text-muted-foreground">独立体育策略 · 每腿 5 Shares · 含费限价总成本 ≤104¢ · 每 10 秒更新</p></div>
      <button type="button" onClick={() => void refresh()} className="rounded-md border border-border bg-surface px-3 py-2 text-sm hover:bg-surface-muted">刷新</button>
    </div>

    {error && <div className="mb-5 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</div>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">Worker</div><div className={`mt-2 text-xl font-semibold ${color}`}>{loading ? '读取中' : mode}</div><div className="mt-2 text-xs text-muted-foreground">心跳 {time(status?.updatedAt)}</div></div>
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">比赛 / 已识别配对</div><div className="mt-2 text-xl font-semibold">{status?.events ?? '—'} / {status?.logicalPairs ?? '—'}</div><div className="mt-2 text-xs text-muted-foreground">最近扫描 {time(status?.checkedAt)}</div></div>
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">有双边盘口 / 符合价格</div><div className="mt-2 text-xl font-semibold">{status?.pricedPairs ?? '—'} / {status?.eligibleCount ?? '—'}</div><div className="mt-2 text-xs text-muted-foreground">40–64¢，优先 45–59¢</div></div>
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">下单模式</div><div className="mt-2 text-xl font-semibold">5 + 5 Shares</div><div className="mt-2 text-xs text-muted-foreground">首笔尝试后暂停核对</div></div>
    </div>

    {status?.message && <div className="mt-5 rounded-lg border border-border bg-surface p-3 text-sm">{status.message}</div>}
    <section className="mt-7 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">扫描中的比赛</h2><p className="text-xs text-muted-foreground">共 {status?.events ?? '—'} 场，识别 {status?.logicalPairs ?? '—'} 组配对 · 点击打开 Polymarket 比赛页</p></div>
      {!status?.games?.length ? <p className="p-5 text-sm text-muted-foreground">当前没有可显示的比赛；等待下一次扫描。</p> :
        <div className="divide-y divide-border-muted">{status.games.map(game =>
          <a key={game.eventSlug} href={`https://polymarket.com/event/${encodeURIComponent(game.eventSlug)}`}
            target="_blank" rel="noopener noreferrer"
            className="flex items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600">
            <span className="min-w-0"><span className="block font-medium">{game.title}</span><span className="block truncate text-xs text-muted-foreground">{game.eventSlug}</span></span>
            <span className="shrink-0 text-right"><span className="block font-semibold">{game.logicalPairs} 组</span><span className="text-xs text-teal-700 dark:text-teal-400">打开比赛 ↗</span></span>
          </a>)}</div>}
    </section>
    <section className="mt-7 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">当前候选</h2><p className="text-xs text-muted-foreground">报价仅为扫描快照，下单前仍会重新核对盘口</p></div>
      {!status?.candidates?.length ? <p className="p-5 text-sm text-muted-foreground">当前没有符合价格规则的交易对。</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-surface-muted text-xs text-muted-foreground"><tr><th className="px-4 py-3">比赛</th><th>类型 / Middle</th><th>两腿</th><th>5 Shares 平均价</th><th>含费限价总成本</th></tr></thead><tbody>{status.candidates.map(item =>
          <tr key={item.pairId} className="border-t border-border-muted"><td className="px-4 py-3">{item.eventSlug}</td><td>{item.kind === 'total' ? '大小分' : '让分'} / {item.middle}</td><td>{item.legs.join(' + ')}<div className="mt-1 font-mono text-[10px] text-subtle-foreground">{item.marketIds.join(' / ')}</div></td><td>{item.prices.map(cents).join(' + ')}</td><td>{cents(item.cappedAllInCost)}</td></tr>)}</tbody></table></div>}
    </section>

    <section className="mt-7 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">最近下单审计</h2><p className="text-xs text-muted-foreground">成交状态以交易所确认的 Shares 为准；单腿风险会显示为 exposed 或 unknown</p></div>
      {!data?.recentTrades.length ? <p className="p-5 text-sm text-muted-foreground">尚无实盘下单记录。</p> :
        <div className="divide-y divide-border-muted">{data.recentTrades.map((trade, index) => <div key={`${trade.pairId}-${index}`} className="grid gap-1 px-4 py-3 text-sm md:grid-cols-[1fr_100px_100px_180px]">
          <div className="break-all font-medium">{trade.pairId ?? '未知交易对'}{trade.reason && <p className="mt-1 text-xs font-normal text-muted-foreground">{trade.reason}</p>}</div>
          <div className="font-mono">{trade.status ?? 'unknown'}</div><div>成交 {trade.fills?.join(' / ') ?? '—'}</div><div className="text-muted-foreground">{time(trade.modifiedAt)}</div>
        </div>)}</div>}
    </section>
    <p className="mt-5 text-xs text-muted-foreground">两笔 FAK 不是原子交易。盘口深度可能在检查与提交之间变化，因此无法保证两腿均成交。</p>
  </div>
}
