'use client'

import { useCallback, useEffect, useState } from 'react'

import type { ArchivedCandidate as Candidate, CandidatePeriod } from '../../sports-middle/archive'
import { candidateCost } from '../../sports-middle/cost'

type Trade = { pairId?: string; status?: string; fills?: [number, number];
  orderIds?: [string | null, string | null]; unwindOrderId?: string | null; reason?: string; modifiedAt: string }
type Archive = { periods: CandidatePeriod[]; total: number; page: number; pageSize: number }
type Dashboard = { success: boolean; workerOnline: boolean; paused: boolean;
  status: { mode: string; updatedAt: string; checkedAt?: string; events?: number;
    logicalPairs?: number; pricedPairs?: number; eligibleCount?: number;
    games?: Array<{ eventSlug: string; title: string; logicalPairs: number;
      totalPairs?: number; spreadPairs?: number }>;
    candidates?: Candidate[]; message?: string } | null;
  recentTrades: Trade[] }

function time(value?: string) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'
}

function cents(value: number) { return `${(value * 100).toFixed(2)}¢` }
function usd(value: number) { return `$${value.toFixed(5)}` }
function signedUsd(value: number) { return `${value > 0 ? '+' : value < 0 ? '−' : ''}${usd(Math.abs(value))}` }
function eventUrl(slug: string) { return `https://polymarket.com/event/${encodeURIComponent(slug)}` }
function CostCells({ item, cost = candidateCost(item) }: { item: Candidate; cost?: CandidatePeriod['cost'] }) {
  return <>
    <td className="whitespace-nowrap py-2 tabular-nums">
      <strong>{usd(cost.totalUsd)}</strong>
      <div className="text-xs text-muted-foreground">本金 {usd(cost.principalUsd)} + 手续费 {usd(cost.feeUsd)}</div>
      <div className="text-xs text-muted-foreground">{cost.legacy ? '旧记录 · 均价估算' : '盘口逐档估算'}{cost.defaultRate && ' · 默认费率'}</div>
    </td>
    <td className="tabular-nums">{usd(item.cappedAllInCost * cost.shares)}
      <div className="text-xs text-muted-foreground">{cents(item.cappedAllInCost)} / 组</div>
    </td>
  </>
}

function middleLabel(item: Candidate) {
  const range = item.middleRange
  return range ? range[0] === range[1] ? String(range[0]) : `${range[0]}–${range[1]}` : String(item.middle)
}

export default function SportsMiddleDashboard() {
  const [data, setData] = useState<Dashboard | null>(null)
  const [archive, setArchive] = useState<Archive | null>(null)
  const [archivePage, setArchivePage] = useState(1)
  const [uniquePairs, setUniquePairs] = useState(true)
  const [profitableOnly, setProfitableOnly] = useState(false)
  const [nbaMarket, setNbaMarket] = useState('')
  const [slugInput, setSlugInput] = useState('')
  const [eventSlug, setEventSlug] = useState('')
  const [archiveError, setArchiveError] = useState<string | null>(null)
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
  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const query = new URLSearchParams({ page: String(archivePage), eventSlug, uniquePairs: String(uniquePairs), profitableOnly: String(profitableOnly) })
        if (nbaMarket) query.set('nbaMarket', nbaMarket)
        const response = await fetch(`/api/sports-middle/archive?${query}`, { cache: 'no-store' })
        if (!response.ok) throw new Error(`留痕接口 ${response.status}`)
        const result = await response.json() as Archive
        if (active) { setArchive(result); setArchiveError(null) }
      } catch (caught) {
        if (active) setArchiveError(caught instanceof Error ? caught.message : '无法读取候选留痕')
      }
    }
    void load()
    const timer = setInterval(() => { void load() }, 20_000)
    return () => { active = false; clearInterval(timer) }
  }, [archivePage, eventSlug, uniquePairs, profitableOnly, nbaMarket])

  const pagePnl = (archive?.periods ?? []).reduce((total, period) => {
    const pnl = period.proxyPnlUsd
    if (period.settlement?.status === 'resolved' && typeof pnl === 'number' && Number.isFinite(pnl)) {
      total.usd += pnl
      total.count++
    }
    return total
  }, { usd: 0, count: 0 })

  const status = data?.status
  const mode = !data?.workerOnline ? '离线' : status?.mode === 'scanning' ? '扫描中' : '异常'
  const color = mode === '扫描中' ? 'text-teal-700 dark:text-teal-400' : 'text-red-700 dark:text-red-400'

  return <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
    <div className="mb-7 flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-widest text-teal-700 dark:text-teal-400">POLYMARKET / SPORTS</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight md:text-3xl">体育 Middle 扫描状态</h1>
        <p className="mt-2 text-sm text-muted-foreground">只读扫描 · 按每腿 5 Shares 计算 · 含费限价总成本 ≤104¢ · 每 10 秒更新</p></div>
      <button type="button" onClick={() => void refresh()} className="rounded-md border border-border bg-surface px-3 py-2 text-sm hover:bg-surface-muted">刷新</button>
    </div>

    {error && <div className="mb-5 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</div>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">Worker</div><div className={`mt-2 text-xl font-semibold ${color}`}>{loading ? '读取中' : mode}</div><div className="mt-2 text-xs text-muted-foreground">心跳 {time(status?.updatedAt)}</div></div>
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">比赛 / 已识别配对</div><div className="mt-2 text-xl font-semibold">{status?.events ?? '—'} / {status?.logicalPairs ?? '—'}</div><div className="mt-2 text-xs text-muted-foreground">最近扫描 {time(status?.checkedAt)}</div></div>
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">有双边盘口 / 符合价格</div><div className="mt-2 text-xl font-semibold">{status?.pricedPairs ?? '—'} / {status?.eligibleCount ?? '—'}</div><div className="mt-2 text-xs text-muted-foreground">40–64¢，优先 45–59¢</div></div>
      <div className="rounded-xl border border-border bg-surface p-4"><div className="text-xs text-muted-foreground">运行模式</div><div className="mt-2 text-xl font-semibold">只读扫描</div><div className="mt-2 text-xs text-muted-foreground">不提交订单</div></div>
    </div>

    {status?.message && <div className="mt-5 rounded-lg border border-border bg-surface p-3 text-sm">{status.message}</div>}
    <section className="mt-7 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">当前候选</h2><p className="text-xs text-muted-foreground">报价仅为扫描快照，不代表可成交价格；此页面不下单</p></div>
      {!status?.candidates?.length ? <p className="p-5 text-sm text-muted-foreground">当前没有符合价格规则的交易对。</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left text-sm"><thead className="bg-surface-muted text-xs text-muted-foreground"><tr><th className="px-4 py-3">比赛</th><th>类型 / Middle</th><th>两腿</th><th>5 Shares 平均价</th><th>含费成本 / 本金 / 手续费</th><th>含费限价上限</th></tr></thead><tbody>{status.candidates.map(item =>
          <tr key={item.pairId} className="border-t border-border-muted"><td className="px-4 py-3"><a href={eventUrl(item.eventSlug)} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline focus-visible:underline dark:text-teal-400">{item.eventSlug} ↗</a></td><td>{item.kind === 'total' ? '大小分' : '让分'} / {middleLabel(item)}</td><td>{item.legs.join(' + ')}<div className="mt-1 font-mono text-[10px] text-subtle-foreground">{item.marketIds.join(' / ')}</div></td><td>{item.prices.map(cents).join(' + ')}</td><CostCells item={item} /></tr>)}</tbody></table></div>}
    </section>

    <section className="mt-7 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">候选留痕</h2><p className="text-xs text-muted-foreground">每腿 5 份，代理盈亏 = 回款 − 本金 − 预估手续费。新记录按卖盘逐档估算，旧记录按两腿均价估算。默认费率参数为 0.05。限价上限仅用于风控，结果不代表实际成交收益。</p></div>
      <form className="flex flex-wrap items-center gap-3 border-b border-border-muted px-4 py-3 text-sm" onSubmit={event => { event.preventDefault(); setArchivePage(1); setEventSlug(slugInput.trim()) }}>
        <input aria-label="搜索比赛 slug" value={slugInput} onChange={event => setSlugInput(event.target.value)} placeholder="搜索比赛 slug" className="min-w-[180px] rounded border border-border bg-surface px-2 py-1" />
        <button type="submit" className="rounded border border-border px-3 py-1 hover:bg-surface-muted">搜索</button>
        <label className="flex items-center gap-2">
          盘口
          <select value={nbaMarket} className="min-h-11 rounded border border-border bg-surface px-2"
            onChange={event => {
              setNbaMarket(event.target.value)
              setArchivePage(1)
              setArchive(null)
              setArchiveError(null)
            }}>
            <option value="">全部</option>
            <option value="spread">NBA 让分</option>
            <option value="total">NBA 大小分</option>
          </select>
        </label>
        <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={uniquePairs} onChange={event => { setUniquePairs(event.target.checked); setArchivePage(1); setArchive(null) }} />同一盘口只显示一次</label>
        <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={profitableOnly} onChange={event => { setProfitableOnly(event.target.checked); setArchivePage(1); setArchive(null); setArchiveError(null) }} />只看盈利比赛</label>
        {uniquePairs && <span className="text-xs text-muted-foreground">保留首次报价及对应盈亏，汇总出现时间和次数</span>}
      </form>
      {archiveError && <p className="p-4 text-sm text-red-700">{archiveError}</p>}
      {!archiveError && !archive && <p className="p-5 text-sm text-muted-foreground">读取中…</p>}
      {!archiveError && archive?.total === 0 && <p className="p-5 text-sm text-muted-foreground">没有符合条件的候选留痕。</p>}
      {!archiveError && !!archive?.periods.length && <div className="overflow-x-auto"><table className="w-full min-w-[1480px] text-left text-sm"><thead className="bg-surface-muted text-xs text-muted-foreground"><tr><th className="px-4 py-3">比赛</th><th>类型 / Middle</th><th>两腿</th><th>代理盈亏</th><th>5 Shares 平均价</th><th>含费成本 / 本金 / 手续费</th><th>含费限价上限</th><th>结算</th><th>首次 / 最近出现</th><th>次数</th></tr></thead><tbody>{archive.periods.map(period => {
        const item = period.candidate
        const settlement = period.settlement
        const pnl = period.proxyPnlUsd
        return <tr key={period.id} className="border-t border-border-muted"><td className="px-4 py-3"><a href={eventUrl(item.eventSlug)} target="_blank" rel="noopener noreferrer" className="text-teal-700 hover:underline focus-visible:underline dark:text-teal-400">{item.eventSlug} ↗</a></td><td>{item.kind === 'total' ? '大小分' : '让分'} / {middleLabel(item)}</td><td>{item.legs.join(' + ')}<div className="mt-1 font-mono text-[10px] text-subtle-foreground">{item.marketIds.join(' / ')}</div></td><td className={pnl == null ? '' : pnl >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-red-700 dark:text-red-400'}>{pnl == null ? (
          <div className="max-w-[210px] break-words py-1 text-xs text-muted-foreground">
            {settlement ? <>{settlement.reason || '待结算'}
              <div className="whitespace-nowrap">上次检查 {time(settlement.checkedAt)}</div>
            </> : '等待首次检查'}
          </div>
        ) : <><span className="whitespace-nowrap">{settlement?.status === 'estimated' && '比分预估 '}{signedUsd(pnl)}</span><div className="whitespace-nowrap text-xs text-muted-foreground">回款 {usd((settlement?.payoutPerShare ?? 0) * period.cost.shares)} − 成本 {usd(period.cost.totalUsd)}</div></>}</td><td>{item.prices.map(cents).join(' + ')}</td><CostCells item={item} cost={period.cost} /><td>{settlement?.status === 'resolved' ? `已结算 ${settlement.legPayouts?.join(' + ')}` : <span>{settlement?.status === 'estimated' ? `比分预估 ${settlement.legPayouts?.join(' + ')}` : '待结算'}{settlement?.status === 'estimated' && settlement.reason && <span className="block max-w-[180px] text-xs text-muted-foreground">{settlement.reason}</span>}</span>}</td><td className="whitespace-nowrap">{time(period.firstSeen)}<br />{time(period.lastSeen)}</td><td>{period.seenCount}</td></tr>
      })}</tbody></table></div>}
      {!archiveError && !!archive?.total && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm">
        <span>第 {archive.page} / {Math.ceil(archive.total / archive.pageSize)} 页 · 共 {archive.total} {uniquePairs ? '组盘口' : '条报价记录'}</span>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span>本页代理盈亏</span>
          <span className={`font-semibold tabular-nums ${pagePnl.count === 0 ? 'text-muted-foreground' : pagePnl.usd >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-red-700 dark:text-red-400'}`}>{pagePnl.count ? signedUsd(pagePnl.usd) : '—'}</span>
          <span className="text-xs text-muted-foreground">已计 {pagePnl.count} 条 · 未计 {archive.periods.length - pagePnl.count} 条预估、待结算或盈亏缺失 · 历史成本代理</span>
        </div>
        <div className="flex gap-2"><button type="button" disabled={archivePage <= 1} onClick={() => setArchivePage(page => page - 1)} className="rounded border border-border px-3 py-1 disabled:opacity-40">上一页</button><button type="button" disabled={archivePage * archive.pageSize >= archive.total} onClick={() => setArchivePage(page => page + 1)} className="rounded border border-border px-3 py-1 disabled:opacity-40">下一页</button></div>
      </div>}
    </section>

    <section className="mt-7 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">扫描中的比赛</h2><p className="text-xs text-muted-foreground">共 {status?.events ?? '—'} 场，识别 {status?.logicalPairs ?? '—'} 组配对 · 点击打开 Polymarket 比赛页</p></div>
      {!status?.games?.length ? <p className="p-5 text-sm text-muted-foreground">当前没有可显示的比赛；等待下一次扫描。</p> :
        <div className="divide-y divide-border-muted">{status.games.map(game =>
          <a key={game.eventSlug} href={eventUrl(game.eventSlug)}
            target="_blank" rel="noopener noreferrer"
            className="flex items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600">
            <span className="min-w-0"><span className="block font-medium">{game.title}</span><span className="block truncate text-xs text-muted-foreground">{game.eventSlug}</span></span>
            <span className="shrink-0 text-right"><span className="block font-semibold">{game.logicalPairs} 组</span><span className="block text-xs text-muted-foreground">{game.totalPairs == null ? '' : `总分 ${game.totalPairs} · 让分 ${game.spreadPairs ?? 0}`}</span><span className="text-xs text-teal-700 dark:text-teal-400">打开比赛 ↗</span></span>
          </a>)}</div>}
    </section>
    <section className="mt-7 rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">历史下单审计</h2><p className="text-xs text-muted-foreground">仅展示此前留存的记录，当前 Worker 不会新增订单</p></div>
      {!data?.recentTrades.length ? <p className="p-5 text-sm text-muted-foreground">尚无实盘下单记录。</p> :
        <div className="divide-y divide-border-muted">{data.recentTrades.map((trade, index) => <div key={`${trade.pairId}-${index}`} className="grid gap-1 px-4 py-3 text-sm md:grid-cols-[1fr_100px_100px_180px]">
          <div className="break-all font-medium">{trade.pairId ?? '未知交易对'}{trade.reason && <p className="mt-1 text-xs font-normal text-muted-foreground">{trade.reason}</p>}</div>
          <div className="font-mono">{trade.status ?? 'unknown'}</div><div>成交 {trade.fills?.join(' / ') ?? '—'}</div><div className="text-muted-foreground">{time(trade.modifiedAt)}</div>
        </div>)}</div>}
    </section>
    <p className="mt-5 text-xs text-muted-foreground">候选和价格仅供研究，不是成交或收益记录。</p>
  </div>
}
