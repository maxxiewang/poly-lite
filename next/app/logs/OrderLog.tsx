import path from 'node:path'
import { cities } from '@/weather-entry/cities'
import { readDay, root } from '@/weather-analysts/files'
import { localDate } from '../api/weather-dashboard/metar/source'
import { fields, legStatus, readLedger } from './ledger'
import { z } from 'zod'

export type Filters = { date?: string; city?: string }
const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai', hour12:false })
const cents = (v: unknown) => typeof v === 'number' ? Math.round(v * 10000) / 100 + '¢' : '—'
const eventLabels: Record<string,string> = {
  dsh_order_attempt:'准备提交', gtd_skipped:'跳过 GTD', order_reconciled:'FAK 对账',
  gtd_reconciled:'GTD 对账', reconcile_manual_review:'FAK 需人工核对', gtd_manual_review:'GTD 需人工核对',
  reconcile_failed:'FAK 对账失败', gtd_reconcile_failed:'GTD 对账失败', gtd_expiry_cancel_requested:'已请求到期撤单',
}

export default async function OrderLog({filters}: {filters: Filters}) {
  const now = new Date()
  const selected = filters.city ? cities.filter(city => String(city.id) === filters.city) : cities
  const valid = !filters.date || z.iso.date().safeParse(filters.date).success
  const days = selected.map(city => {
    const date = filters.date || localDate(now, city.timezone)
    return { city, date, key: city.id + ':' + date }
  })
  async function results() {
    if (!valid || !days.length) return <p>请选择有效的城市和市场日期。</p>
    const ledger = readLedger(path.join(root, 'entry-orders.sqlite'), days.map(d => d.key))
    const records = await Promise.all(days.map(d => readDay(d.city.id, d.date)))
    const rows = days.flatMap(({city, date, key}, i) => {
      const entry = ledger?.get(key)
      const buys = (records[i]?.analysts.dsh ?? []).flatMap(run => {
        const out = run.outcome
        return run.trigger !== 'settlement' && out.status === 'completed' && out.entryDecision?.action === 'BUY_YES'
          ? [{id:run.id, at:out.finishedAt, label:out.entryDecision.label}] : []
      })
      const fak = entry?.fak
      if (fak && !buys.some(b => b.id === fak.signal_id)) buys.push({id:fak.signal_id,at:'',label:'信号档案缺失'})
      return buys.map(b => ({...b,city:city.nameCn,date,entry: fak?.signal_id === b.id ? entry : undefined,
        otherClaim: !!fak && fak.signal_id !== b.id, sortAt:b.at || fak?.updated_at || ''}))
    }).sort((a,b) => b.sortAt.localeCompare(a.sortAt))
    return <>
      {!ledger && <p>该目录尚无 DSH 订单账本。</p>}
      {!rows.length && <p>所选市场日暂无买入信号或下单申请。</p>}
      {rows.map(r => {
        const e = r.entry, fak = e?.fak, gtd = e?.gtd
        const quote = fields(e?.attempt?.fields)
        const fakResult = fields(fak?.details)
        const gtdResult = fields(gtd?.details)
        return <article key={r.id} className="space-y-2 rounded border border-border bg-surface p-4">
          <h2 className="font-semibold">{r.city} · {r.label} <small className="font-normal text-muted-foreground">当地市场日 {r.date}</small></h2>
          <p>信号发布时间 {r.at ? time(r.at) : '—'} · {fak ? '已有下单申请' : r.otherClaim ? '本城市日已由其他信号占位' : '未查到下单申请'}</p>
          {fak && <>
            <p><b>FAK</b> {legStatus(fak)}　<b>GTD</b> {gtd ? legStatus(gtd) : e.skipped ? '已跳过' : '无挂单记录'}</p>
            {fakResult.stage === 'post' && typeof fakResult.httpStatus === 'number' &&
              <p>FAK 提交返回 HTTP {fakResult.httpStatus}{fak.order_id ? '' : '，未取得订单号'}</p>}
            {typeof quote.bestAsk === 'number' && typeof quote.maxPrice === 'number' && quote.bestAsk > quote.maxPrice &&
              <p>提交准备时，卖一高于 FAK 最高买价。</p>}
            {gtdResult.platformStatus === 'CANCELED' && <p>GTD 平台状态为已撤单。</p>}
            {e.attempt && <p>提交准备 {time(e.attempt.at)} · 买一 {cents(quote.bestBid)} · 卖一 {cents(quote.bestAsk)} · 最高买价 {cents(quote.maxPrice)} · FAK 预算 {String(quote.maxSpendUsd ?? '—')} 美元</p>}
            {gtd && <p>GTD 挂价 {cents(gtd.price)} × {gtd.shares} 份 · 计划到期 {time(new Date(gtd.expires_at*1000).toISOString())}</p>}
          </>}
          <details><summary className="cursor-pointer py-2">信号编号、订单回执与对账明细</summary>
            <p className="break-all">信号编号 {r.id}</p>
            {fak && <div className="space-y-2">
              {([['FAK',fak],['GTD',gtd]] as const).map(([name,leg]) => leg && <div key={name}>
                <p className="break-all">{name} 订单号 {leg.order_id || '未取得'}</p>
                <pre className="whitespace-pre-wrap break-all text-xs">{leg.details}</pre>
              </div>)}
              <h3 className="font-medium">最近 20 条执行事件</h3>
              {e.events.map((event,i) => <details key={i}><summary className="cursor-pointer py-1">{time(event.at)} · {eventLabels[event.event] ?? event.event}</summary>
                <pre className="whitespace-pre-wrap break-all text-xs">{event.fields}</pre></details>)}
            </div>}
          </details>
        </article>
      })}
    </>
  }
  let content
  try { content = await results() } catch { content = <p role="alert">读取失败，请检查 Web 进程对 DSH 目录和 SQLite 账本的读取权限及档案格式。</p> }
  return <section className="mx-auto w-full max-w-[1600px] space-y-3 px-3 py-3 sm:px-5 lg:px-8 text-sm text-foreground">
    <h1 className="border-b border-border-muted pb-2 text-lg font-semibold tracking-tight">DSH 下单日志</h1>
    <form className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface px-3 py-2">
      <label>城市 <select className="rounded border border-border bg-background px-2 py-1 text-sm" name="city" defaultValue={filters.city ?? ''}><option value="">全部</option>{cities.map(c=><option key={c.id} value={c.id}>{c.nameCn}</option>)}</select></label>
      <label>当地市场日 <input className="rounded border border-border bg-background px-2 py-1 text-sm" type="date" name="date" defaultValue={filters.date}/></label>
      <button className="rounded border border-border bg-surface-muted px-3 py-1 font-medium hover:bg-background" type="submit">查询 / 刷新</button>
    </form>
    <p className="text-muted-foreground">日期留空时查询各城市当地今天。事件时间均为北京时间。</p>
    {content}
  </section>
}
