'use client'

import { useQuery } from '@tanstack/react-query'
import { RefreshCw, Shield } from 'lucide-react'

type Position = {
  token: string; title: string; state: string; remainingShares: number; orderId: string | null; note: string
  review?: { due: number; metar: string | null; reason: string | null; percent: number | null; target: number | null }
}
type Snapshot = {
  enabled: boolean; initialized: boolean; thresholdCents: number; exitPercent: number
  health: { healthy: boolean; at: number; phase: string } | null
  positions: Position[]
  events: { at: number; token: string | null; event: string; details: string }[]
}
const labels: Record<string,string> = {
  watching:'监控中', reviewing:'DSH 复核', sizing:'计算退出份数', exiting:'执行退出', submitting:'卖单提交中',
  reconciling:'卖单对账中', unknown:'需要人工核对', done:'本轮结束',
  dsh_review_due:'等待 DSH 判断', dsh_channel_open:'卖一触线，进入复核', dsh_hold:'HOLD · 继续持有',
  dsh_exit:'EXIT · 决定退出', exit_target_locked:'退出目标已锁定', dsh_exit_sized:'已锁定退出目标',
  sell_submitted:'已提交卖单', order_reconciled:'成交已核对', position_left_monitor:'持仓移出监控',
  open_orders_block_exit:'等待挂单清空', no_sellable_balance:'暂无可卖余额', empty_bid_book:'当前无买盘',
  remaining_below_market_minimum:'剩余份数低于最小委托量', manual_control_paused:'人工接管中',
  external_order_history_unknown:'其他订单尚待核对', other_execution_pending:'其他委托执行中',
  submission_unknown_manual_review:'提交结果待人工核对', submission_unknown:'提交结果未知',
  awaiting_order_finality:'等待订单终态', order_rejected:'卖单被拒', awaiting_dsh_review:'等待 DSH 复核',
}
const label = (code: string) => labels[code] ?? code
const time = (at: number) => new Date(at).toLocaleString('zh-CN',{hour12:false})
const panel = 'rounded-lg border border-border bg-surface'
const muted = 'text-sm text-muted-foreground'

function PositionCard({p}: {p:Position}) {
  const plan = p.review
  const target = plan?.target
  return <article className={panel+' min-w-0 space-y-3 p-4'}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="min-w-0 flex-1 break-words font-semibold">{p.title || p.token}</h3>
      <span className="rounded border border-border px-2 py-1 text-xs">{label(p.state)}</span>
    </div>
    {target != null ? <div className="text-sm tabular-nums">退出目标 <b>{target}</b> 份 · 待卖 <b>{p.remainingShares}</b> 份{plan?.percent != null && ' · 本轮 '+plan.percent+'%'}</div>
      : <p className={muted}>{['watching','reviewing','sizing'].includes(p.state) ? '记录持仓' : '账本余量'} {p.remainingShares} 份</p>}
    {plan?.reason && <p className="break-words text-sm">{plan.reason}</p>}
    {p.state==='reviewing' && plan && plan.due>0 && <p className={muted}>预约复核 · {time(plan.due)}{plan.metar!==null && '，新 METAR 可提前唤醒'}</p>}
    {p.note && <p className={muted}>{label(p.note)}</p>}
    {p.orderId && <p className="break-all font-mono text-xs text-muted-foreground">订单 {p.orderId}</p>}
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
  const healthy=data?.health?.healthy && Date.now()-data.health.at<30000
  const status=query.isError?'连接失败':!data?'读取中':!data.enabled?'已停用':data.health?.phase==='initialization_failed'?'持仓发现异常':
    !data.initialized?'等待初始化':!data.health?'暂无心跳':healthy?'监控运行中':'心跳已过期'
  const names=new Map(data?.positions.map(p=>[p.token,p.title]))
  return <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-9">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="flex items-center gap-2 text-2xl font-semibold"><Shield aria-hidden="true" className="h-6 w-6 text-teal-600"/>天气持仓止损</h1>
        <p className={muted+' mt-1'}>自动更新间隔 10 秒 · 最近心跳 {data?.health ? time(data.health.at) : '—'}</p></div>
      <button type="button" disabled={query.isFetching} onClick={()=>void query.refetch()} className={panel+' flex min-h-11 items-center gap-2 px-4 text-sm hover:bg-surface-muted disabled:opacity-60'}>
        <RefreshCw size={15} aria-hidden="true"/>{query.isFetching?'更新中':'刷新'}</button>
    </header>
    {query.isError && <p role="alert" className="rounded border border-amber-500 p-3 text-sm">{data?'更新失败，以下为上次快照。':'暂时无法读取止损状态。'} 可点击刷新重试。</p>}
    <dl className={panel+' grid grid-cols-2 gap-4 p-4 sm:grid-cols-4 sm:p-5'}>
      {Object.entries({'服务状态':status,'卖一唤醒线':data?'≤ '+data.thresholdCents+'¢':'—','配置退出比例':data?data.exitPercent+'%':'—','DSH 复核中':data?String(data.positions.filter(p=>p.state==='reviewing').length):'—'}).map(([key,value])=>
        <div key={key}><dt className={muted}>{key}</dt><dd className="mt-2 text-lg font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    {data && <>
      <section><h2 className="mb-3 text-lg font-semibold">持仓监控 <span className={muted}>{data.positions.length}</span></h2>
        {data.positions.length ? <div className="grid gap-3 md:grid-cols-2">{data.positions.map(p=><PositionCard key={p.token} p={p}/>)}</div>
          : <p className={panel+' p-5 '+muted}>{data.initialized?'账本中暂无持仓记录。':'等待 worker 完成持仓发现。'}</p>}
      </section>
      <section><h2 className="mb-3 text-lg font-semibold">最近事件</h2>
        <div className={panel+' divide-y divide-border'}>{data.events.length ? data.events.map((e,i)=>
          <details key={[e.at,e.event,e.token,i].join('/')} className="min-w-0 px-4">
            <summary className="min-h-11 cursor-pointer py-3 text-sm"><strong>{label(e.event)}</strong>
              <span className="ml-2 text-muted-foreground">{time(e.at)}</span>
              {e.token && <span className="ml-2 break-all">{names.get(e.token) || e.token}</span>}</summary>
            <pre className="mb-3 whitespace-pre-wrap break-all rounded bg-surface-muted p-3 text-xs">{e.details}</pre>
          </details>) : <p className={'p-5 '+muted}>暂无执行或复核事件。</p>}</div>
      </section>
    </>}
  </div>
}
