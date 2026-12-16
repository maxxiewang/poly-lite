'use client'
import ProfitFilter from './ProfitFilter'
import type { Review } from './review'
import { receiptFor } from './receipt'
import {
  initialFilter,
  roiLabel,
  conservativeLabel,
  withinLimits,
  type Basis,
} from '@/sports-arbitrage/filters'
import { useEffect, useState } from 'react'
import type { ArchivePage, Period, Observation } from '@/sports-arbitrage/archive'

const control = 'min-h-11 rounded-lg border border-border bg-surface px-3 text-sm disabled:opacity-50'
const date = (at: number) =>
  new Date(at).toLocaleString('zh-CN', { hour12: false }) + '.' + String(at % 1000).padStart(3, '0')
const usd = (v: number) => '$' + v.toFixed(5)
const cents = (v: number) => (100 * v).toFixed(2) + '¢'
const state = { open: '最近观测为正', ended: '价差已消失', gap: '数据中断，后续未知' }
function ReturnSummary({ period: p, basis }: { period: Period; basis: Basis }) {
  const peak = { q: p.first.q, total: p.first.q - p.peak, pnl: p.peak }
  return (
    <span className="grid grid-cols-3 gap-2 text-center tabular-nums">
      {(
        [
          ['first', '首次', p.first],
          ['peak', '最高', peak],
          ['last', '最后', p.last],
        ] as const
      ).map(([key, label, quote]) => (
        <span
          key={key}
          className={
            basis === key ? 'rounded-lg bg-surface-muted py-2 text-teal-700 dark:text-teal-400' : 'py-2'
          }
        >
          <span className="block text-xs">{label}收益率</span>
          <strong className="block mt-1">{roiLabel(quote)}</strong>
        </span>
      ))}
    </span>
  )
}

function Replay({ period: p, limits }: { period: Period; limits?: Review['limits'] }) {
  const [page, setPage] = useState(1)
  const [list, setList] = useState<Observation[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    setError(false)
    fetch('/api/sports-arbitrage/archive?id=' + p.id + '&page=' + page, { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then((data) => {
        if (active) setList(data)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [page, p.id, p.count])
  return (
    <div className="space-y-2 rounded-lg bg-surface-muted p-3 text-xs leading-5">
      <div className="break-all">
        Predict #{p.market.id} · Poly {p.market.conditionId} · {p.market.slug}
      </div>
      <p>
        首次预计赚 {usd(p.first.pnl)}（{date(p.firstAt)}） · 最后一次正价差预计赚 {usd(p.last.pnl)}（
        {date(p.lastAt)}）
        {p.endAt != null ? (
          <>
            {' '}
            · 消失 {date(p.endAt)} · 首次至消失 {p.endAt - p.firstAt} ms
          </>
        ) : (
          <> · 观测跨度 {p.lastAt - p.firstAt} ms</>
        )}
      </p>
      {error
        ? '明细读取失败'
        : !list
          ? '读取中…'
          : list.map(({ at, quote: q }) => (
              <div key={at} className="flex flex-wrap gap-x-4 border-t border-border py-2 tabular-nums">
                <b>{date(at)}</b>
                <span>
                  Predict {cents(q.predictPrice)} · 扣 {q.withheld.toFixed(5)} 份
                </span>
                <span>
                  Poly {cents(q.polyPrice)} · 费 {usd(q.polyFee)}
                </span>
                <span>两边均价合计 {cents(q.predictPrice + q.polyPrice)}</span>
                <span>含费总成本 {usd(q.total)}</span>
                {q.predictAt && q.polyAt ? (
                  <span>盘口时间差 {Math.abs(q.predictAt - q.polyAt)} ms</span>
                ) : null}
                <span>
                  预计利润 +{usd(q.pnl)} · 预计收益率 {roiLabel(q)} · 保守收益率 {conservativeLabel(q)}
                </span>
                {limits && withinLimits(q.q, q.costCap, limits) && (
                  <b className="text-teal-700 dark:text-teal-400">符合当前成本和收益门槛</b>
                )}
                {q.pnl === p.peak && <b className="text-teal-700 dark:text-teal-400">本段最高收益率</b>}
              </div>
            ))}
      {p.count > 50 && (
        <Pager
          page={page}
          pages={Math.ceil(p.count / 50)}
          change={(n) => {
            setList(undefined)
            setPage(n)
          }}
        />
      )}
    </div>
  )
}
function Pager({ page, pages, change }: { page: number; pages: number; change: (n: number) => void }) {
  return (
    <div className="flex items-center justify-end gap-3 py-2">
      <button className={control} disabled={page <= 1} onClick={() => change(page - 1)}>
        上一页
      </button>
      <span>
        {page} / {Math.max(1, pages)}
      </span>
      <button className={control} disabled={page >= pages} onClick={() => change(page + 1)}>
        下一页
      </button>
    </div>
  )
}
export default function OpportunityHistory({
  revision,
  review,
}: {
  revision: number
  review: Review | null
}) {
  const [legacy, setLegacy] = useState(false)
  const [filter, setFilter] = useState(initialFilter)
  const [basis, setBasis] = useState<Basis>('peak')
  const [term, setTerm] = useState(''),
    [kind, setKind] = useState(''),
    [size, setSize] = useState('0')
  const [page, setPage] = useState(1),
    [selected, select] = useState<number>()
  const [data, setData] = useState<ArchivePage>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        page: String(page),
        legacy: legacy ? '1' : '0',
        term,
        kind,
        size,
        basis,
        metric: filter.metric,
        min: String(filter.min),
        budget: String(filter.budget),
      })
      fetch('/api/sports-arbitrage/archive?' + params, { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw Error()
          return r.json()
        })
        .then((result) => {
          if (active) {
            setError(false)
            setData(result)
          }
        })
        .catch(() => {
          if (active) setError(true)
        })
    }, 180)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [term, page, kind, size, basis, filter, revision, legacy])
  function reset(n = 1) {
    setPage(n)
    select(undefined)
    setData(undefined)
    setError(false)
  }
  const periods = data?.periods.map((p) => ({ p, receipt: legacy ? null : receiptFor(p, review) })) ?? []
  return (
    <section className="mt-6 rounded-xl border border-border bg-surface p-4 text-sm">
      <h2 className="text-base font-semibold">
        {legacy ? '旧版报价 · 未核验同步性' : '正价差留痕'}
        {data && !error && (
          <span className="ml-2 text-sm font-normal">
            筛选命中 {data.total} / {data.counts[0]} 条
          </span>
        )}
        {!legacy && data && !error && review?.receipts && (
          <span className="ml-2 text-sm font-normal text-teal-700 dark:text-teal-400">
            本页双边成交 {periods.filter((row) => row.receipt === '双边足额成交').length} 条
          </span>
        )}
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        收益率按双边买足并正常结算估算，已扣费。成交仅看实盘回执，未匹配到回执的留痕不计入成交。
        {!legacy && !review?.receipts && ' 暂无可匹配的实盘回执数据。'}
      </p>
      <label className="mt-2 flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={legacy}
          onChange={(e) => {
            reset()
            setLegacy(e.target.checked)
          }}
        />
        仅查看旧版记录
      </label>
      {legacy && (
        <p className="mt-2 text-amber-700 dark:text-amber-300">
          旧记录可能混用了不同时间的盘口，无法确认当时能否同时买入。此处仅供排查。
        </p>
      )}
      <div className="my-4 flex flex-wrap gap-3">
        <input
          className={control + ' min-w-0 flex-auto'}
          aria-label="搜索留痕"
          placeholder="搜索球队、盘口或市场 ID"
          maxLength={128}
          value={term}
          onChange={(e) => {
            reset()
            setTerm(e.target.value)
          }}
        />
        <select
          className={control}
          aria-label="留痕类型"
          value={kind}
          onChange={(e) => {
            reset()
            setKind(e.target.value)
          }}
        >
          <option value="">全部类型</option>
          {['胜负', '让分', '大小分'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select
          className={control}
          aria-label="留痕份额"
          value={size}
          onChange={(e) => {
            reset()
            setSize(e.target.value)
          }}
        >
          <option value="0">全部份额</option>
          {[5, 10, 25, 50, 100, 500].map((n) => (
            <option key={n} value={n}>
              {n} 净份 / 腿
            </option>
          ))}
        </select>
        <select
          className={control}
          aria-label="留痕利润口径"
          value={basis}
          onChange={(e) => {
            reset()
            setBasis(e.target.value as Basis)
          }}
        >
          <option value="peak">按最高收益率筛选</option>
          <option value="first">按首次记录筛选</option>
          <option value="last">按最后一次正价差筛选</option>
        </select>
      </div>
      <ProfitFilter
        filter={filter}
        counts={error ? undefined : data?.counts}
        change={(f) => {
          reset()
          setFilter(f)
        }}
      />
      <p className="mb-3 text-xs text-muted-foreground">
        同一盘口、方向和份额的连续正价差合并为一条。不同份额的利润不能相加。
        {!legacy && review?.limits && (
          <>
            {' '}
            展开查看逐次报价，当前门槛为含费成本上限 ≤ ${review.limits.maxTotalUsd} 且保守收益率 ≥{' '}
            {review.limits.minRoiPercent}%。
          </>
        )}
      </p>
      {error
        ? '留痕查询失败，请刷新重试'
        : !data
          ? '读取中…'
          : !data.periods.length
            ? '暂无符合条件的历史正价差记录'
            : periods.map(({ p, receipt }) => (
                <div key={p.id} className="border-t border-border-muted">
                  <button
                    className="grid w-full gap-2 py-4 text-left lg:grid-cols-[1.5fr_1.4fr_1fr] lg:items-center"
                    aria-expanded={selected === p.id}
                    onClick={() => select(selected === p.id ? undefined : p.id)}
                  >
                    <span>
                      <b>{p.market.question}</b>
                      <span className="block text-xs text-muted-foreground">
                        {p.market.kind} · 两边各 {p.first.q} 净份 · Predict{' '}
                        {(p.market.directions ?? p.market.labels)[p.first.i]} + Poly{' '}
                        {(p.market.directions ?? p.market.labels)[1 - p.first.i]}
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        首次 {date(p.firstAt)} · 记录 {p.count} 次
                      </span>
                    </span>
                    <ReturnSummary period={p} basis={basis} />
                    <span className="flex flex-wrap items-center justify-between gap-1 lg:flex-col lg:items-end">
                      {receipt && (
                        <strong
                          className={
                            receipt === '双边足额成交'
                              ? 'text-teal-700 dark:text-teal-400'
                              : 'text-amber-800 dark:text-amber-300'
                          }
                        >
                          {receipt}
                        </strong>
                      )}
                      {state[p.state]}
                      <span className="text-xs text-muted-foreground">最后记录 {date(p.lastAt)}</span>
                      <span className="text-xs text-teal-700 dark:text-teal-400">
                        {selected === p.id ? '收起' : '查看逐次报价'}
                      </span>
                    </span>
                  </button>
                  {selected === p.id && <Replay period={p} limits={legacy ? undefined : review?.limits} />}
                </div>
              ))}
      {data && data.pages > 1 && <Pager page={page} pages={data.pages} change={reset} />}
    </section>
  )
}
