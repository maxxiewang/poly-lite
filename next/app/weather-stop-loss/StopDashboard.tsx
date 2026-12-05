'use client'

import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'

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
  watching:'Watching', reviewing:'DSH review', sizing:'Sizing exit', exiting:'Exiting', submitting:'Submitting sell order',
  reconciling:'Reconciling order', unknown:'Manual review required', done:'Cycle complete',
  dsh_review_due:'Awaiting DSH decision', dsh_channel_open:'Ask trigger reached', dsh_hold:'Hold position',
  dsh_exit:'Exit position', exit_target_locked:'Exit target locked', dsh_exit_sized:'Exit size confirmed',
  sell_submitted:'Sell order submitted', order_reconciled:'Fills reconciled', position_left_monitor:'Removed from monitoring',
  open_orders_block_exit:'Waiting for open orders to clear', no_sellable_balance:'No sellable balance', empty_bid_book:'No bids',
  remaining_below_market_minimum:'Below minimum order size', manual_control_paused:'Manual control active',
  external_order_history_unknown:'External orders pending reconciliation', other_execution_pending:'Another order is pending',
  submission_unknown_manual_review:'Submission requires manual review', submission_unknown:'Submission status unknown',
  awaiting_order_finality:'Awaiting final order status', order_rejected:'Order rejected', awaiting_dsh_review:'Awaiting DSH review',
}
const label = (code: string) => labels[code] ?? code
const time = (at: number) => new Date(at).toLocaleString('en-GB',{hour12:false})
const panel = 'rounded-[7px] border border-border bg-surface'
const muted = 'text-sm text-muted-foreground'

function PositionCard({p}: {p:Position}) {
  const plan = p.review
  const target = plan?.target
  return <article className={panel+' min-w-0 space-y-3 p-4'}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="min-w-0 flex-1 break-words font-semibold">{p.title || p.token}</h3>
      <span className="rounded-md bg-surface-muted px-2 py-1 text-xs font-medium text-muted-foreground">{label(p.state)}</span>
    </div>
    {target != null ? <div className="text-sm tabular-nums">Exit target <b>{target}</b> shares · Remaining to sell <b>{p.remainingShares}</b> shares{plan?.percent != null && ' · This cycle '+plan.percent+'%'}</div>
      : <p className={muted}>{['watching','reviewing','sizing'].includes(p.state) ? 'Tracked position' : 'Ledger balance'} {p.remainingShares} shares</p>}
    {plan?.reason && <p className="break-words text-sm">{plan.reason}</p>}
    {p.state==='reviewing' && plan && plan.due>0 && <p className={muted}>Scheduled review · {time(plan.due)}{plan.metar!==null && ' · New METAR can trigger an earlier review'}</p>}
    {p.note && <p className={muted}>{label(p.note)}</p>}
    {p.orderId && <p className="break-all font-mono text-xs text-muted-foreground">Order {p.orderId}</p>}
  </article>
}

export default function StopDashboard() {
  const query = useQuery<Snapshot>({
    queryKey:['weather-stop-loss'], refetchInterval:10000, staleTime:0, retry:false, refetchOnWindowFocus:true,
    queryFn:async ({signal})=>{
      const response=await fetch('/api/weather-stop-loss',{signal,cache:'no-store'})
      if (!response.ok) throw new Error('Failed to load stop-loss status')
      return response.json()
    },
  })
  const data=query.data
  const healthy=data?.health?.healthy && Date.now()-data.health.at<30000
  const status=query.isError?'Connection failed':!data?'Loading':!data.enabled?'Disabled':data.health?.phase==='initialization_failed'?'Position discovery failed':
    !data.initialized?'Awaiting initialization':!data.health?'No heartbeat':healthy?'Monitoring':'Heartbeat stale'
  const names=new Map(data?.positions.map(p=>[p.token,p.title]))
  return <div className="mx-auto w-full max-w-[1600px] space-y-4 px-3 py-3 sm:px-5 lg:px-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">Stop Loss</h1>
        <p className={muted+' mt-1'}>Updates every 10 seconds · Last heartbeat {data?.health ? time(data.health.at) : '—'}</p></div>
      <button type="button" disabled={query.isFetching} onClick={()=>void query.refetch()} className={panel+' flex min-h-[30px] items-center gap-1.5 px-2 text-xs font-medium hover:bg-surface-muted disabled:opacity-60'}>
        <RefreshCw size={15} aria-hidden="true"/>{query.isFetching?'Updating':'Refresh'}</button>
    </header>
    {query.isError && <p role="alert" className="rounded border border-amber-500 p-3 text-sm">{data?'Update failed. Showing the last snapshot.':'Stop-loss status is unavailable.'} Select Refresh to retry.</p>}
    <dl className={panel+' grid grid-cols-2 gap-4 p-4 sm:grid-cols-4 sm:p-5'}>
      {Object.entries({'Service status':status,'Ask trigger':data?'≤ '+data.thresholdCents+'¢':'—','Configured exit':data?data.exitPercent+'%':'—','DSH reviews':data?String(data.positions.filter(p=>p.state==='reviewing').length):'—'}).map(([key,value])=>
        <div key={key}><dt className={muted}>{key}</dt><dd className="mt-2 text-lg font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    {data && <>
      <section><h2 className="mb-3 text-lg font-semibold">Positions <span className={muted}>{data.positions.length}</span></h2>
        {data.positions.length ? <div className="grid gap-3 md:grid-cols-2">{data.positions.map(p=><PositionCard key={p.token} p={p}/>)}</div>
          : <p className={panel+' p-5 '+muted}>{data.initialized?'No positions in the ledger.':'Waiting for the worker to discover positions.'}</p>}
      </section>
      <section><h2 className="mb-3 text-lg font-semibold">Recent events</h2>
        <div className={panel+' space-y-1'}>{data.events.length ? data.events.map((e,i)=>
          <details key={[e.at,e.event,e.token,i].join('/')} className="min-w-0 px-4">
            <summary className="min-h-11 cursor-pointer py-3 text-sm"><strong>{label(e.event)}</strong>
              <span className="ml-2 text-muted-foreground">{time(e.at)}</span>
              {e.token && <span className="ml-2 break-all">{names.get(e.token) || e.token}</span>}</summary>
            <pre className="mb-3 whitespace-pre-wrap break-all rounded bg-surface-muted p-3 text-xs">{e.details}</pre>
          </details>) : <p className={'p-5 '+muted}>No recent execution or review events.</p>}</div>
      </section>
    </>}
  </div>
}
