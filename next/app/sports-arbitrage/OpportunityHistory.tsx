'use client'
import ProfitFilter from './ProfitFilter'
import { initialFilter, type Basis } from '@/sports-arbitrage/filters'
import { useEffect, useState } from 'react'
import type { ArchivePage, Period, Observation } from '@/sports-arbitrage/archive'

const control = 'min-h-11 rounded-lg border border-border bg-surface px-3 text-sm disabled:opacity-50'
const date = (at: number) =>
  new Date(at).toLocaleString('zh-CN', { hour12: false }) + '.' + String(at % 1000).padStart(3, '0')
const usd = (v: number) => '$' + v.toFixed(5)
const cents = (v: number) => (100 * v).toFixed(2) + '¢'
const state = { open: '最近观测为正', ended: '价差已消失', gap: '观测中断' }
function Replay({ period: p }: { period: Period }) {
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
        首次 {date(p.firstAt)} · 最近 {date(p.lastAt)}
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
                <span>总成本 {usd(q.total)}</span>
                <span>预计利润 +{usd(q.pnl)}</span>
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
export default function OpportunityHistory({ revision }: { revision: number }) {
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
  }, [term, page, kind, size, basis, filter, revision])
  function reset(n = 1) {
    setPage(n)
    select(undefined)
    setData(undefined)
    setError(false)
  }
  return (
    <section className="mt-6 rounded-xl border border-border bg-surface p-4 text-sm">
      <h2 className="text-base font-semibold">盈利盘口留痕 {data && '· ' + data.total + ' 条'}</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        仅记录扣费后为正的快照，同盘口、同方向、同净份额连续出现合并。不同规模共用深度，利润不可相加。无实际成交。
      </p>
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
          <option value="peak">峰值达标</option>
          <option value="first">首次达标</option>
          <option value="last">最近达标</option>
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
        每个连续区间计一条。峰值为事后最高报价，最近指最后一次正价差。展开可查看完整过程。
      </p>
      {error
        ? '留痕查询失败，请刷新重试'
        : !data
          ? '读取中…'
          : !data.periods.length
            ? '暂无符合条件的历史正价差记录'
            : data.periods.map((p) => (
                <div key={p.id} className="border-t border-border-muted">
                  <button
                    className="grid w-full gap-2 py-4 text-left md:grid-cols-[2fr_1fr_1fr_1fr_1.2fr]"
                    aria-expanded={selected === p.id}
                    onClick={() => select(selected === p.id ? undefined : p.id)}
                  >
                    <span>
                      <b>{p.market.question}</b>
                      <span className="block text-xs text-muted-foreground">
                        {p.market.kind} · {p.first.q} 净份 · Predict {p.market.labels[p.first.i]} + Poly{' '}
                        {p.market.labels[1 - p.first.i]}
                      </span>
                    </span>
                    <span>
                      首次 +{usd(p.first.pnl)}
                      <span className="block text-xs">{date(p.firstAt)}</span>
                    </span>
                    <span className="text-teal-700 dark:text-teal-400">
                      峰值 +{usd(p.peak)}
                      <span className="block text-xs">峰值成本 {usd(p.first.q - p.peak)}</span>
                    </span>
                    <span>
                      最近 +{usd(p.last.pnl)}
                      <span className="block text-xs">{date(p.lastAt)}</span>
                    </span>
                    <span>
                      {state[p.state]} · {p.count} 次
                      <span className="block text-xs text-muted-foreground">
                        {selected === p.id ? '收起' : '查看逐次报价'}
                      </span>
                    </span>
                  </button>
                  {selected === p.id && <Replay period={p} />}
                </div>
              ))}
      {data && data.pages > 1 && <Pager page={page} pages={data.pages} change={reset} />}
    </section>
  )
}
