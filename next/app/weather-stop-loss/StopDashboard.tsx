'use client'

import { useQuery } from '@tanstack/react-query'
import type { Appointment } from '../../weather-stop-loss/review'
import { RefreshCw } from 'lucide-react'

type Position = {
  token: string; title: string; state: string; remainingShares: number; orderId: string | null; note: string
  review?: { appointment?: Appointment | null; due: number; metar: string | null; reason: string | null; percent: number | null; target: number | null }
}
type Snapshot = {
  enabled: boolean; initialized: boolean; thresholdCents: number; exitPercent: number
  health: { fresh: boolean; at: number; phase: string } | null
  positions: Position[]
  events: { at: number; token: string | null; event: string; details: string }[]
}
const labels: Record<string,string> = {
  watching: '监测中',
  reviewing: 'DSH 复核中',
  sizing: '计算卖出份额',
  exiting: '退出中',
  submitting: '正在提交卖单',
  reconciling: '核对订单中',
  unknown: '需要人工核对',
  done: '本轮结束',
  dsh_review_due: '等待 DSH 判断',
  dsh_channel_open: '卖一达到唤醒阈值',
  dsh_hold: '继续持有',
  dsh_exit_invalidated: '盘口已变化或不完整，退出决定失效',
  dsh_exit: '决定退出',
  exit_target_locked: '已锁定卖出目标',
  dsh_exit_sized: '已确认卖出份额',
  sell_submitted: '已提交卖单',
  order_reconciled: '已核对成交',
  position_left_monitor: '已移出监测',
  open_orders_block_exit: '等待挂单处理完毕',
  no_sellable_balance: '无可卖份额',
  empty_bid_book: '盘口无买单',
  remaining_below_market_minimum: '低于最小下单量',
  manual_control_paused: '手动管理中',
  external_order_history_unknown: '外部订单待核对',
  other_execution_pending: '其他订单处理中',
  submission_unknown_manual_review: '提交结果需人工核对',
  submission_unknown: '提交状态未知',
  awaiting_order_finality: '等待订单最终状态',
  order_rejected: '订单被拒绝',
  awaiting_dsh_review: '等待 DSH 复核',
  missing_order_id: '缺少订单编号',
  invalid_fill: '成交数据异常',
  invalid_reconciliation_state: '订单核对状态异常',
}
const label = (code: string) => labels[code] ?? code
const time = (at: number) => new Date(at).toLocaleString('zh-CN',{hour12:false})
const panel = 'rounded-[7px] border border-border bg-surface'
const muted = 'text-sm text-muted-foreground'

function watchText(w: Appointment['marketWatches'][number]) {
  switch (w.type) {
    case 'HOLDER_ASK_BELOW': return '持仓卖一 ≤ ' + w.cents + '¢'
    case 'HOLDER_ASK_ABOVE': return '持仓卖一 ≥ ' + w.cents + '¢'
    case 'HIGHER_ASK_ABOVE': return '高一档卖一 ≥ ' + w.cents + '¢'
    case 'ASK_GAP': return '持仓卖一减高一档卖一 ≤ ' + w.maxCents + '¢'
    case 'HIGHER_LEADS': return '高一档卖一持续领先 ' + w.holdSeconds + ' 秒'
  }
}

function PositionCard({p}: {p:Position}) {
  const plan = p.review
  const target = plan?.target
  return <article className={panel+' min-w-0 space-y-3 p-4'}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="min-w-0 flex-1 break-words font-semibold">{p.title || p.token}</h3>
      <span className="rounded-md bg-surface-muted px-2 py-1 text-xs font-medium text-muted-foreground">{label(p.state)}</span>
    </div>
    {target != null ? <div className="text-sm tabular-nums">计划卖出 <b>{target}</b> 份 · 剩余待卖 <b>{p.remainingShares}</b> 份{plan?.percent != null && ' · 本轮卖出比例 '+plan.percent+'%'}</div>
      : <p className={muted}>{['watching','reviewing','sizing'].includes(p.state) ? '监测持仓' : '账本余额'} {p.remainingShares} 份</p>}
    {plan?.reason && <p className="break-words text-sm">{plan.reason}</p>}
    {p.state==='reviewing' && plan && plan.due>0 && <div className="space-y-1 break-words text-sm">
      <p className={muted}>下次复核 · {time(plan.due)}</p>
      {plan.appointment && <p>复核重点 · {plan.appointment.nextCheck}</p>}
      {(plan.metar !== null || !!plan.appointment?.marketWatches.length) && <p className={muted}>
        提前复核 · {[...(plan.appointment?.marketWatches.map(watchText) ?? []), ...(plan.metar !== null ? ['收到新机场报文'] : [])].join(' 或 ')}
      </p>}
    </div>}
    {p.note && !(p.note==='dsh_review_due' && plan?.due) && <p className={muted}>{label(p.note)}</p>}
    {p.orderId && <p className="break-all font-mono text-xs text-muted-foreground">订单编号 {p.orderId}</p>}
  </article>
}

export default function StopDashboard() {
  const query = useQuery<Snapshot>({
    queryKey:['weather-stop-loss'], refetchInterval:10000, staleTime:0, retry:false, refetchOnWindowFocus:true,
    queryFn:async ({signal})=>{
      const response=await fetch('/api/weather-stop-loss',{signal,cache:'no-store'})
      if (!response.ok) throw new Error('止损状态读取失败')
      return response.json()
    },
  })
  const data=query.data
  const health=data?.health
  const status=query.isError?'读取失败':!data?'加载中':!data.enabled?'已停用':!health?'尚未收到心跳':
    !health.fresh?'心跳已超时':health.phase==='initialization_failed'?'持仓扫描失败，等待重试':
    health.phase==='discovering'?'正在扫描持仓':health.phase==='stopping'?'正在停止':'监测中'
  const names=new Map(data?.positions.map(p=>[p.token,p.title]))
  return <div className="mx-auto w-full max-w-[1600px] space-y-4 px-3 py-3 sm:px-5 lg:px-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">持仓止损</h1>
        <p className={muted+' mt-1'}>每 10 秒刷新 · 最近心跳 {data?.health ? time(data.health.at) : '—'}</p></div>
      <button type="button" disabled={query.isFetching} onClick={()=>void query.refetch()} className={panel+' flex min-h-[30px] items-center gap-1.5 px-2 text-xs font-medium hover:bg-surface-muted disabled:opacity-60'}>
        <RefreshCw size={15} aria-hidden="true"/>{query.isFetching?'刷新中':'刷新'}</button>
    </header>
    {query.isError && <p role="alert" className="rounded border border-amber-500 p-3 text-sm">{data?'刷新失败，当前显示上次读取的数据。':'无法读取止损状态。'}请点击刷新重试。</p>}
    <dl className={panel+' grid grid-cols-2 gap-4 p-4 sm:grid-cols-4 sm:p-5'}>
      {Object.entries({'服务状态':status,'卖一唤醒阈值':data?'≤ '+data.thresholdCents+'¢':'—','退出时卖出比例':data?data.exitPercent+'%':'—','DSH 复核中':data?String(data.positions.filter(p=>p.state==='reviewing').length):'—'}).map(([key,value])=>
        <div key={key}><dt className={muted}>{key}</dt><dd className="mt-2 text-lg font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    {data && <>
      <section><h2 className="mb-3 text-lg font-semibold">监测持仓 <span className={muted}>{data.positions.length}</span></h2>
        {data.positions.length ? <div className="grid gap-3 md:grid-cols-2">{data.positions.map(p=><PositionCard key={p.token} p={p}/>)}</div>
          : <p className={panel+' p-5 '+muted}>{data.initialized?'当前账本没有持仓。':'等待首次持仓扫描。'}</p>}
      </section>
      <section><h2 className="mb-3 text-lg font-semibold">最近事件</h2>
        <div className={panel+' space-y-1'}>{data.events.length ? data.events.map((e,i)=>
          <details key={[e.at,e.event,e.token,i].join('/')} className="min-w-0 px-4">
            <summary className="min-h-11 cursor-pointer py-3 text-sm"><strong>{label(e.event)}</strong>
              <span className="ml-2 text-muted-foreground">{time(e.at)}</span>
              {e.token && <span className="ml-2 break-all">{names.get(e.token) || e.token}</span>}</summary>
            <pre className="mb-3 whitespace-pre-wrap break-all rounded bg-surface-muted p-3 text-xs">{e.details}</pre>
          </details>) : <p className={'p-5 '+muted}>暂无执行或复核记录。</p>}</div>
      </section>
    </>}
  </div>
}
