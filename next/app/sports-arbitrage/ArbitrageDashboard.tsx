'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Pause, Play, RefreshCw, Search } from 'lucide-react'
import {
  plausibleCost,
  initialFilter,
  thresholds,
  meets,
  roiLabel,
  conservativeLabel,
} from '@/sports-arbitrage/filters'
import ProfitFilter from './ProfitFilter'
import OpportunityHistory from './OpportunityHistory'
import type { WorkerStatus } from '@/sports-arbitrage/worker-status'
import type { Snapshot } from '@/sports-arbitrage/scan'

const teal = 'text-teal-700 dark:text-teal-400'
const amber = 'text-amber-800 dark:text-amber-300'
const control = 'min-h-11 rounded-lg border border-border bg-surface px-3 text-sm'
const cents = (v: number | null) => (v == null ? '—' : (v * 100).toFixed(2) + '¢')
const time = (v: number) => new Date(v).toLocaleTimeString('zh-CN', { hour12: false })
const sizes = [5, 10, 25, 50, 100, 500]
type Quote = Snapshot['rows'][number]['quotes'][number]
function profitable(q: Quote) {
  return q.positive && Number.isFinite(q.pnl) && q.pnl > 0 && plausibleCost(q.q, q.total) && q.total < q.q
}
function profitLabel(value: number) {
  return value < 0.000005 ? '<$0.00001' : '+$' + value.toFixed(5)
}

function TradingPanel({ trial, at }: { trial: NonNullable<Snapshot['trial']>; at: number }) {
  const execution = trial.execution
  const full = trial.recent.length >= trial.maxRolling24h
  const capped = trial.games.length > 0 && trial.games.every((g) => g.count >= trial.maxPerGame)
  return (
    <section className="mt-5 space-y-2 rounded-xl border border-border bg-surface px-5 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {execution ? '实盘对冲 · 提交记录' : '多次对冲模拟'} · 近 24 小时 {trial.recent.length}/
          {trial.maxRolling24h} 笔
        </h2>
        <span className={teal}>
          {full
            ? '已达 24 小时上限'
            : capped
              ? '当前比赛均已达上限'
              : trial.blockedUntil > at
                ? '暂停至 ' + time(trial.blockedUntil)
                : '等待复核 ' + trial.pending + ' 条'}
        </span>
      </div>
      {execution && (
        <div
          role="status"
          className={execution.locked ? 'font-semibold text-red-600 dark:text-red-400' : amber}
        >
          实盘 · {execution.message}
          {execution.last && (
            <p className="text-xs">
              最近登记 {time(execution.last.at)} · 成本上限 ${execution.last.costCap.toFixed(5)} · Predict{' '}
              {execution.last.predictOk ? '足额成交' : execution.last.predictEmpty ? '未成交' : '未核实'} ·
              Poly {execution.last.polyOk ? '足额成交' : execution.last.polyEmpty ? '未成交' : '未核实'}
            </p>
          )}
        </div>
      )}
      <p>
        每笔两边合计 ≤ ${trial.maxTotalUsd}（含费） · 保守收益率 ≥ {trial.minRoiPercent}% · 同场间隔至少{' '}
        {trial.gameCooldownMs / 60000} 分钟
      </p>
      <p className="text-xs text-muted-foreground">
        按当前配置，每场最多 {trial.maxPerGame} 笔（合计 ${(trial.maxPerGame * trial.maxTotalUsd).toFixed(2)}
        ） · 近 24 小时{execution ? '登记报价合计' : '已模拟投入'} $
        {trial.recent.reduce((sum, pair) => sum + pair.confirmed.quote.total, 0).toFixed(2)}
      </p>
      {trial.games.map((g) => (
        <p key={g.game} className="text-xs text-muted-foreground">
          {g.game} · {execution ? '已登记' : '已模拟'} {g.count}/{trial.maxPerGame} 笔{' '}
          {g.count >= trial.maxPerGame ? ' · 本场停止' : g.until > at ? ' · 冷却至 ' + time(g.until) : ''}
        </p>
      ))}
      {trial.recent.map(({ confirmed: c, initial }) => {
        const poly = c.quote.q * c.quote.polyPrice + c.quote.polyFee
        return (
          <div key={c.condition} className="space-y-1 rounded-lg bg-surface-muted p-3 tabular-nums">
            <b>
              {c.question} · 各 {c.quote.q} 净份
            </b>
            <p>
              Predict {c.predict} ${(c.quote.total - poly).toFixed(5)} + Poly {c.poly} ${poly.toFixed(5)}
            </p>
            <p>
              首次 {time(initial.at)} {roiLabel(initial.quote)} → 复核 {time(c.at)} {roiLabel(c.quote)} · 保守{' '}
              {conservativeLabel(c.quote)}
            </p>
            <p>
              报价含费总投入 ${c.quote.total.toFixed(5)} · 预计利润 {profitLabel(c.quote.pnl)}
            </p>
          </div>
        )
      })}
      <p className="text-xs text-muted-foreground">
        同一盘口只记一次。按等净份额复核，独立于下方筛选。
        {execution ? '登记报价和预计利润不代表实际成交，异常时暂停并人工核对。' : '仅模拟报价，不代表成交。'}
      </p>
    </section>
  )
}

export default function ArbitrageDashboard() {
  const [data, setData] = useState<Snapshot>()
  const [lastAt, setLastAt] = useState<number | null>()
  const [worker, setWorker] = useState<WorkerStatus>()
  const [serverAt, setServerAt] = useState(0)
  const [archive, setArchive] = useState(false)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [paused, setPaused] = useState(false)
  const [filter, setFilter] = useState(initialFilter)
  const [size, setSize] = useState(5)
  const [kind, setKind] = useState('')
  const [term, setTerm] = useState('')
  const [limit, setLimit] = useState(30)
  const [history, setHistory] = useState<SnapshotSummary[]>([])
  const lock = useRef(false)
  const refresh = useCallback(async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      const r = await fetch('/api/sports-arbitrage/status', {
        cache: 'no-store',
        signal: AbortSignal.timeout(30000),
      })
      if (!r.ok) throw Error()
      const result: {
        snapshot: Snapshot | null
        lastAt: number | null
        worker?: WorkerStatus | null
        serverAt?: number
      } = await r.json()
      setWorker(result.worker ?? undefined)
      setServerAt(result.serverAt ?? Date.now())
      setLastAt(result.lastAt)
      setRevision((v) => v + 1)
      const s = result.snapshot
      if (!s) {
        setError(false)
        setData(undefined)
        return
      }
      setData(s)
      setHistory((old) =>
        [
          {
            at: s.live?.catalogAt ?? s.at,
            duration: s.duration,
            count: s.rows.length,
            failed: Object.keys(s.errors),
          },
          ...old.filter((v) => v.at !== (s.live?.catalogAt ?? s.at)),
        ].slice(0, 10),
      )
      setError(false)
    } catch {
      setData(undefined)
      setWorker(undefined)
      setError(true)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    if (paused) return
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 3000)
    return () => clearInterval(timer)
  }, [paused, refresh])
  const rows = error ? [] : (data?.rows ?? [])
  const quoted = rows.filter((row) => row.quotes.some((q) => q.q === size))
  const wins = quoted.flatMap((row) => {
    const directions = row.quotes.filter((q) => q.q === size && profitable(q)).sort((a, b) => b.pnl - a.pnl)
    return directions.length ? [{ row, best: directions[0], directions }] : []
  })
  const matches = (row: Snapshot['rows'][number]) =>
    (!kind || row.kind === kind) &&
    [row.slug, row.question, ...row.labels, String(row.id)]
      .join(' ')
      .toLowerCase()
      .includes(term.trim().toLowerCase())
  const candidates = wins.filter(({ row }) => matches(row))
  const counts = thresholds.map(
    (min) => candidates.filter(({ best }) => meets(best, { ...filter, min })).length,
  )
  const filtered = candidates
    .filter(({ best }) => meets(best, filter))
    .sort((a, b) => b.best.pnl - a.best.pnl)
  const otherSizes = sizes.filter(
    (n) =>
      n !== size &&
      rows.some(
        (row) => matches(row) && row.quotes.some((q) => q.q === n && profitable(q) && meets(q, filter)),
      ),
  )
  const unavailable = error
    ? '快照读取失败'
    : lastAt === undefined
      ? '读取中'
      : !worker
        ? lastAt
          ? '快照已过期'
          : '未收到 Worker 状态，请检查 sports-arbitrage-live 日志'
        : worker.phase === 'failed'
          ? 'Worker 运行失败'
          : worker.phase === 'stopped'
            ? 'Worker 已停止'
            : serverAt - worker.at > 10000
              ? 'Worker 心跳中断'
              : worker.phase === 'starting'
                ? 'Worker 启动中'
                : worker.phase === 'scanning'
                  ? '首轮扫描中 · ' + Math.max(0, Math.floor((serverAt - worker.started) / 1000)) + ' 秒'
                  : '快照已过期'
  const partial = data && Object.keys(data.errors).length > 0
  const stats = [
    ['扫描市场', rows.length, new Set(rows.map((r) => r.slug)).size + ' 场 NBA 比赛'],
    ['单一关联 ID', rows.filter((r) => r.linked).length, 'Predict 提供的关联'],
    [
      '规则与方向通过',
      data?.errors.Gamma && !rows.some((r) => r.matched) ? '—' : rows.filter((r) => r.matched).length,
      '同场 · 同线 · 相反方向',
    ],
    ['可估价市场', partial && !quoted.length ? '—' : quoted.length, size + ' 净份 / 腿'],
    ['正价差市场', quoted.length ? wins.length : '—', quoted.length ? '按较优方向计数' : '等待双边报价'],
  ]
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 pb-24 text-foreground sm:px-8 sm:py-9">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className={'text-xs font-semibold tracking-widest ' + teal}>NBA / POLYMARKET × PREDICT</div>
          <h1 className="mt-1 text-2xl font-semibold">同盘口对冲扫描</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {data?.trial?.execution ? '实盘监控' : '行情监控'} ·{' '}
            {paused ? '仅暂停页面刷新' : '行情推送触发重算 · 页面每 3 秒刷新'} · 页面暂停不影响后台
          </p>
        </div>
        <div className="flex gap-2">
          <button className={control + ' flex items-center gap-2'} onClick={() => setPaused(!paused)}>
            {paused ? <Play size={15} /> : <Pause size={15} />}
            {paused ? '继续' : '暂停'}
          </button>
          <button
            disabled={busy}
            className="flex min-h-11 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm text-white hover:bg-teal-800 disabled:opacity-70"
            onClick={refresh}
          >
            <RefreshCw size={15} className={busy ? 'motion-safe:animate-spin' : ''} />
            {busy ? '读取中' : '刷新快照'}
          </button>
        </div>
      </header>
      {worker?.blocked && (
        <div
          role="alert"
          className="mt-4 break-words rounded-lg bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300"
        >
          <b>{worker.phase === 'failed' ? '扫描失败' : '实盘已禁用'}</b> · {worker.blocked}
        </div>
      )}
      {data?.trial?.recent && <TradingPanel trial={data.trial} at={data.at} />}
      <section className="mt-6 rounded-xl border border-border bg-surface">
        <div
          className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-border-muted px-5 py-4 text-sm"
          role="status"
        >
          <span className="text-xs text-muted-foreground">REST 复核</span>
          {(['Predict', 'Gamma', 'CLOB'] as const).map((source) => {
            const issue = data?.errors[source]
            const active = data?.calls[source]
            return (
              <span key={source} className="inline-flex items-center gap-2">
                <span
                  className={
                    'h-2 w-2 rounded-full ' +
                    (issue ? 'bg-amber-500' : active ? 'bg-teal-500' : 'bg-slate-400')
                  }
                />
                {source}
                <span className={issue ? amber : 'text-muted-foreground'}>
                  {issue ||
                    (active
                      ? '已响应'
                      : data
                        ? '未执行'
                        : worker?.phase === 'scanning'
                          ? '扫描中'
                          : '暂无快照')}
                </span>
              </span>
            )
          })}
          <span className="text-xs tabular-nums text-muted-foreground sm:ml-auto">
            {data
              ? '快照 ' + time(data.at) + ' · 目录扫描耗时 ' + (data.duration / 1000).toFixed(1) + 's'
              : unavailable}
          </span>
        </div>
        {data?.live && (
          <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-border-muted px-5 py-3 text-xs tabular-nums">
            {[data.live.predict, data.live.poly].map((feed, i) => (
              <div key={i}>
                <b>{i ? 'Polymarket' : 'Predict'} WS </b>
                <span
                  className={
                    feed.target && feed.connected === feed.connections && feed.books === feed.target
                      ? teal
                      : amber
                  }
                >
                  {!feed.target
                    ? '等待可订阅市场'
                    : `连接 ${feed.connected}/${feed.connections} · 盘口 ${feed.books}/${feed.target}`}
                </span>
                <div className="mt-1 text-muted-foreground">
                  消息 {feed.updates} · 重连 {feed.retries} · 异常 {feed.failures} ·{' '}
                  {feed.last ? time(feed.last) : '尚无推送'}
                </div>
              </div>
            ))}
            <div className="text-muted-foreground">
              目录更新 {time(data.live.catalogAt)}
              <div className="mt-1">累计重算 {data.live.calculations} 次</div>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-5">
          {stats.map(([title, value, hint], i) => (
            <div key={title}>
              <div className="text-sm text-muted-foreground">{title}</div>
              <div className={'my-1 text-3xl font-semibold tabular-nums ' + (i === 4 ? teal : '')}>
                {data ? value : '—'}
              </div>
              <div className="text-xs text-muted-foreground">
                {data ? hint : lastAt === undefined && !error ? '加载中' : '暂无数据'}
              </div>
            </div>
          ))}
        </div>
      </section>
      {data && (
        <section className="mt-3 rounded-xl border border-border bg-surface p-4 text-sm">
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <b className={data.coverage.complete ? teal : amber}>
              NBA 开放市场目录 · {data.coverage.complete ? '已遍历' : '未扫完'} {data.coverage.pages} 页
            </b>
            <span>
              返回 {data.coverage.fetched} · 重复 {data.coverage.duplicates} · 非目标 {data.coverage.excluded}
            </span>
            <span>Predict 有盘口 {data.coverage.books}</span>
            <span>
              可估价 {data.coverage.priced} / {rows.length} · 双向可估 {data.coverage.both}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            <span>可估价 / 市场数（任一份额）</span>
            {data.coverage.types.map((t) => (
              <span key={t.kind}>
                {t.kind} {t.priced} / {t.total}
              </span>
            ))}
            {Object.entries(data.coverage.reasons).map(([k, n]) => (
              <span key={k}>
                {k} {n}
              </span>
            ))}
          </div>
        </section>
      )}
      {!data && !error && lastAt !== undefined && (
        <p className={'mt-4 text-sm ' + amber}>
          {lastAt ? '上次快照 ' + time(lastAt) + '，已隐藏旧候选。' : ''} 历史留痕仍可查询。
        </p>
      )}
      {(error || partial || (data && !data.coverage.complete)) && (
        <div
          className={'mt-3 flex items-start gap-2 rounded-lg bg-amber-500/10 px-4 py-3 text-sm ' + amber}
          role="status"
        >
          <AlertTriangle size={17} className="mt-0.5 shrink-0" />
          <span>
            {error ? '本轮请求失败，已清空候选。 ' : ''}
            {partial ? '部分数据源异常，缺失报价未计入结果。 ' : ''}
            {data && !data.coverage.complete ? '市场分页未完成，本轮仅显示部分结果。' : ''}
          </span>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        {['当前正价差', '盈利盘口留痕'].map((name, i) => (
          <button
            key={name}
            aria-pressed={archive === !!i}
            className={control + (archive === !!i ? ' font-semibold border-teal-600 ' + teal : '')}
            onClick={() => setArchive(!!i)}
          >
            {name}
          </button>
        ))}
      </div>
      {archive ? (
        <OpportunityHistory revision={revision} />
      ) : (
        <>
          <section className="mt-6 rounded-xl border border-border bg-surface">
            <div className="flex flex-wrap items-center gap-3 p-4">
              <h2 className="mr-auto font-semibold">
                扣费后正价差{' '}
                <span className="ml-1 text-sm font-normal text-muted-foreground">{filtered.length}</span>
              </h2>
              <label className={control + ' flex w-full items-center gap-2 sm:w-56'}>
                <Search size={16} />
                <input
                  className="w-full min-w-0 bg-transparent"
                  aria-label="搜索盘口"
                  placeholder="球队、盘口或市场 ID"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                />
              </label>
              <select
                aria-label="盘口类型"
                className={control}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                <option value="">全部类型</option>
                {['胜负', '让分', '大小分'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <select
                aria-label="每腿净份额"
                className={control}
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
              >
                {sizes.map((q) => (
                  <option value={q} key={q}>
                    {q} 净份 / 腿
                  </option>
                ))}
              </select>
            </div>
            <div className="px-4">
              <ProfitFilter
                filter={filter}
                counts={quoted.length ? counts : undefined}
                change={(f) => {
                  setFilter(f)
                  setLimit(30)
                }}
              />
              <p className="pb-3 text-xs text-muted-foreground">
                页面筛选使用估算值。交易按两边订单含费成本上限计算保守收益率，缺少有效上限时显示“—”并跳过。两项均假设双边足额成交且结算一致。
              </p>
            </div>
            <div className="hidden grid-cols-[2fr_1.4fr_1.2fr_1fr_1.15fr] gap-3 bg-surface-muted px-5 py-3 text-xs text-muted-foreground md:grid">
              <span>比赛 / 盘口</span>
              <span>Predict · 买入均价</span>
              <span>Poly · 对冲均价</span>
              <span>含费成本 / 组</span>
              <span>预计 / 保守收益率</span>
            </div>
            {filtered.slice(0, limit).map(({ row: r, best, directions }) => (
              <details key={r.id} className="border-b border-border-muted text-sm tabular-nums">
                <summary className="grid cursor-pointer list-none grid-cols-2 items-center gap-3 px-5 py-4 hover:bg-surface-muted md:grid-cols-[2fr_1.4fr_1.2fr_1fr_1.15fr]">
                  <div className="col-span-2 md:col-span-1">
                    <div className="font-medium">{r.question}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {r.kind} · {r.slug.slice(4).toUpperCase()}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground md:hidden">Predict 买入均价</span>
                    <div>
                      {(r.directions ?? r.labels)[best.i]} {cents(best.predictPrice)}
                    </div>
                  </div>
                  <div>
                    <span className="block text-xs text-muted-foreground md:hidden">Poly 对冲均价</span>
                    {(r.directions ?? r.labels)[1 - best.i]} {cents(best.polyPrice)}
                  </div>
                  <div>
                    <span className="mr-1 text-xs text-muted-foreground md:hidden">含费 / 组</span>
                    {cents(best.total / size)}
                    <span className="block text-xs text-muted-foreground">
                      费前 {cents(best.polyPrice + best.predictPrice)}
                    </span>
                  </div>
                  <div className={teal}>
                    <strong>
                      <span className="md:hidden">预计 </span>
                      {roiLabel(best)}
                    </strong>
                    <span className="ml-2 text-xs">⌄</span>
                    <span className="block text-xs text-muted-foreground">
                      保守 {conservativeLabel(best)}
                    </span>
                  </div>
                </summary>
                <div className="space-y-2 bg-surface-muted px-5 py-4 text-xs leading-5">
                  <p>
                    <a
                      className={teal + ' underline'}
                      href={'https://predict.fun/market/' + encodeURIComponent(r.slug)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Predict #{r.id} ↗
                    </a>{' '}
                    · {r.linked ? '有单一关联 ID' : '关联待核验'} · 费率 {r.bps} bps · 滚球延迟{' '}
                    {r.delay ?? '未知'} ms
                  </p>
                  {directions
                    .filter((q) => meets(q, filter))
                    .map((q) => (
                      <p key={q.i}>
                        Predict {(r.directions ?? r.labels)[q.i]} {cents(q.predictPrice)} + Poly{' '}
                        {(r.directions ?? r.labels)[1 - q.i]} {cents(q.polyPrice)} · Predict 扣{' '}
                        {q.withheld.toFixed(4)} 份 · Poly 费 ${q.polyFee.toFixed(5)} · 总成本 $
                        {q.total.toFixed(5)} · 预计利润 {profitLabel(q.pnl)} · 预计收益率 {roiLabel(q)} ·
                        保守收益率 {conservativeLabel(q)}
                      </p>
                    ))}
                </div>
              </details>
            ))}
            {!filtered.length && (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {!data
                  ? error
                    ? '请求失败，请重新刷新'
                    : lastAt === undefined
                      ? '正在扫描…'
                      : '暂无有效后台快照'
                  : !quoted.length
                    ? '当前净份额缺少可估价的双边报价，无法判断是否盈利'
                    : !wins.length
                      ? `本轮已估价 ${quoted.length} 个市场，每腿 ${size} 净份暂无扣费后正价差`
                      : '当前筛选条件下没有正价差机会'}
                {otherSizes.length > 0 && (
                  <span className="mt-3 block">
                    其他净份额达到门槛
                    {otherSizes.map((n) => (
                      <button key={n} className={control + ' ml-2 ' + teal} onClick={() => setSize(n)}>
                        {n} 份
                      </button>
                    ))}
                  </span>
                )}
              </p>
            )}
            {filtered.length > limit && (
              <button className={'min-h-11 w-full text-sm ' + teal} onClick={() => setLimit(limit + 30)}>
                再显示 30 条
              </button>
            )}
          </section>
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            点击盘口查看费用与方向。按两侧净份额相等、稳定币等值估算，含吃单费，未计兑换、调拨和撮合延迟。快照价差不代表可成交收益。
          </p>
          <section className="mt-6 rounded-xl border border-border bg-surface p-5">
            <h2 className="font-semibold">
              本次目录扫描记录 <span className="text-xs font-normal text-muted-foreground">最近 10 轮</span>
            </h2>
            {history.map((h) => (
              <div key={h.at} className="mt-3 flex flex-wrap gap-3 text-sm tabular-nums">
                <span>{time(h.at)}</span>
                <span>{h.count} 个市场</span>
                <span>{(h.duration / 1000).toFixed(1)}s</span>
                <span className={h.failed.length ? amber : teal}>
                  {h.failed.length ? h.failed.join(' / ') + ' 异常' : '请求完成'}
                </span>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  )
}
type SnapshotSummary = { at: number; duration: number; count: number; failed: string[] }
