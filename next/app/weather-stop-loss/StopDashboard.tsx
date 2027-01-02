'use client'

import { useMemo, useState } from 'react'
import { EXIT_RULES } from '../../weather-stop-loss/logic'
import { queryOptions, useQueries, useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import {
  Activity, ArrowUpRight, Check, ChevronDown, ChevronRight, AlertCircle, Clock3,
  History, Layers3, ListFilter, Radar, RefreshCw, ShieldCheck, X,
} from 'lucide-react'
import {
  attention, categories, clock, day, describeEvent, executing, hasMarketTitle, marketName, noteText,
  positionTone, price, shares, stateLabel, temperatureLabel, watchText, when,
  type Category, type EventView, type Position, type Snapshot, type Tone,
} from './stop-view'

const surface = 'min-w-0 rounded-xl border border-border bg-surface'
const control = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600'
const muted = 'text-muted-foreground'
const tones: Record<Tone,string> = {
  blue:'bg-blue-50 text-blue-800 dark:bg-blue-400/15 dark:text-blue-200',
  green:'bg-emerald-50 text-emerald-800 dark:bg-emerald-400/15 dark:text-emerald-200',
  red:'bg-rose-50 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200',
  amber:'bg-amber-50 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200',
  gray:'bg-slate-100 text-slate-600 dark:bg-slate-400/15 dark:text-slate-300',
}
function Badge({tone,text}:{tone:Tone;text:string}) {
  return <span className={'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold leading-4 '+tones[tone]}>
    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current"/>{text}
  </span>
}

function service(data:Snapshot | undefined, error:boolean):[Tone,string] {
  if (error) return ['red','刷新失败']
  if (!data) return ['gray','加载中']
  if (!data.enabled) return ['gray','服务已停用']
  if (!data.health) return ['gray','等待心跳']
  if (!data.health.fresh) return ['red','心跳超时']
  switch (data.health.phase) {
    case 'initialization_failed': return ['red','扫描失败，等待重试']
    case 'discovering': return ['blue','扫描持仓中']
    case 'stopping': return ['gray','正在停止']
    default: return ['green','监测正常']
  }
}

function EndReview({p,name}:{p:Position;name:string}) {
  const client = useQueryClient()
  const mutation = useMutation({
    retry:false,
    mutationFn:async () => {
      const response = await fetch('/api/weather-stop-loss',{
        method:'POST',headers:{'Content-Type':'application/json','X-Stop-Action':'end-review'},
        body:JSON.stringify({token:p.token,updatedAt:p.updatedAt}),
      })
      if (response.status===409) throw new Error('持仓状态已变化或有订单处理中，请核对后再试。')
      if (!response.ok) throw new Error('结束复核失败，请刷新确认持仓状态。')
    },
    onSettled:()=>client.invalidateQueries({queryKey:['weather-stop-loss']}),
  })
  return <div className="space-y-2">
    <button type="button" disabled={mutation.isPending} className={control+' w-full disabled:opacity-60'}
      onClick={()=>{
        if (window.confirm(name+'\n\n确认人工结束复核？本次持仓将停止自动止损，不会卖出。移出监测后重新加入才会恢复监测。')) mutation.mutate()
      }}>{mutation.isPending?'正在结束复核…':'人工结束复核'}</button>
    {mutation.isError && <p role="alert" className={'rounded-lg p-2 text-sm '+tones.red}>
      {mutation.error.message.startsWith('持仓状态') ? mutation.error.message : '未能确认操作结果，请刷新核对。'}
    </p>}
  </div>
}

function PositionCard({p,name,selected,onSelect}:{p:Position;name:string;selected:boolean;onSelect:()=>void}) {
  const plan = p.review, appointment = plan?.appointment
  const next = p.state==='reviewing' && plan && plan.due>0
  const target = plan?.target
  const quote = appointment?.baseline
  const conditions = [...(appointment?.marketWatches.map(watchText) ?? []), ...(plan?.metar != null ? ['收到新机场报文'] : [])]
  const note = p.note==='dsh_review_due' && next ? '' : noteText(p.note)
  return <article className={surface+' space-y-3 p-4 sm:p-5 '+(selected?'ring-2 ring-teal-600 dark:ring-teal-400':'')}>
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="break-words text-[15px] font-semibold leading-6" title={p.title}>{name}</h3>
        <p className={'mt-1 text-[13px] '+muted}>{target!=null?'本轮目标 '+shares(target)+(plan?.percent!=null?' · '+plan.percent+'%':'') :
          (p.state==='done'?'账本余量 ':'持有 ')+shares(p.remainingShares)}</p>
      </div>
      <Badge tone={positionTone(p)} text={stateLabel(p.state)}/>
    </div>
    {target != null && <div className="space-y-2">
      <div className="h-1.5 overflow-hidden rounded-full bg-border-muted"><div className="h-full rounded-full bg-teal-600" style={{width:(target ? Math.max(0,Math.min(100,(1-p.remainingShares/target)*100)) : 0)+'%'}}/></div>
      <p className="text-[13px]">{p.state==='done'?'本轮结束':'剩余待卖 '+shares(p.remainingShares)}</p>
    </div>}
    {quote && <div className="rounded-lg bg-surface-muted px-3 py-2 text-xs">
      <div className={'mb-2 flex flex-wrap justify-between gap-x-2 gap-y-1 '+muted}>
        <span>复核时盘口 · {when(quote.at,Date.now())}</span>
        {appointment?.challenger && <span>竞争档 {temperatureLabel(appointment.challenger)}</span>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {([['持仓卖一',quote.holder?.ask],['竞争档卖一',quote.higher?.ask],['卖一差',quote.askGap]] as const).map(([key,value])=>
          <div key={key}><p className={muted}>{key}</p><p className="mt-0.5 text-base font-semibold">{key==='卖一差' && value!=null && value>0?'+':''}{price(value)}</p></div>)}
      </div>
    </div>}
    {plan?.reason && <p className="break-words text-sm leading-[1.7]">{plan.reason}</p>}
    {note && <p className={'rounded-lg px-3 py-2 text-[13px] leading-5 '+tones[attention(p)?'red':'gray']}>{note}</p>}
    {next && <div className="space-y-1.5 break-words border-t border-border-muted pt-3 text-[13px] leading-5">
      <p className="flex items-center gap-1.5 font-medium"><Clock3 size={14} aria-hidden/>下次复核 · {when(plan.due,Date.now())}</p>
      {appointment && <p><span className={muted}>复核重点　</span>{appointment.nextCheck}</p>}
      {!!conditions.length && <p><span className={muted}>提前复核　</span>{conditions.join(' 或 ')}</p>}
    </div>}
    {['watching','paused','reviewing'].includes(p.state) && <EndReview p={p} name={name}/>}
    <div className="flex flex-wrap items-center justify-between gap-1 text-[13px]">
      <details className={'min-w-0 open:w-full '+muted}>
        <summary className="cursor-pointer py-3">{p.orderId?'市场与订单编号':'市场编号'}</summary>
        <p className="select-all break-all font-mono text-xs">Token · {p.token}</p>
        {p.orderId && <p className="mt-2 select-all break-all font-mono text-xs">订单 · {p.orderId}</p>}
      </details>
      <button type="button" aria-pressed={selected} onClick={onSelect} className="flex min-h-11 items-center gap-1 font-medium text-[var(--yes-ink)] hover:underline">
        {selected?'取消筛选':'查看相关事件'}<ChevronRight size={15} aria-hidden/>
      </button>
    </div>
  </article>
}

function EventRow({entry,name}:{entry:EventView;name:string}) {
  const [open,setOpen] = useState(false)
  const Icon = entry.tone==='red' ? AlertCircle : entry.event==='order_reconciled' ? Check :
    entry.category==='监测' ? Radar : entry.category==='交易' || entry.tone==='amber' ? ArrowUpRight :
      entry.event==='dsh_hold' ? ShieldCheck : Activity
  return <li className="relative min-w-0">
    <div aria-hidden className="absolute bottom-0 left-[30px] top-0 w-px bg-border-muted sm:left-[108px]"/>
    <div className="relative grid min-w-0 grid-cols-[28px_minmax(0,1fr)] gap-x-3 px-4 sm:grid-cols-[62px_28px_minmax(0,1fr)] sm:px-5">
      <time dateTime={new Date(entry.at).toISOString()} className={'hidden pt-[22px] text-[13px] sm:block '+muted}>{clock(entry.at)}</time>
      <span className={'mt-4 flex h-7 w-7 items-center justify-center rounded-full ring-4 ring-surface '+tones[entry.tone]}><Icon size={15} strokeWidth={2} aria-hidden/></span>
      <div className="min-w-0 border-b border-border-muted">
        <button type="button" onClick={()=>setOpen(!open)} aria-expanded={open}
          className="group block w-full min-w-0 rounded-md py-4 text-left focus-visible:outline-offset-2 focus-visible:outline-teal-600">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
              <Badge text={entry.label} tone={entry.tone}/>
              <time className={'text-xs sm:hidden '+muted}>{clock(entry.at)}</time>
              <span className="w-full break-words text-[14px] font-semibold leading-6 sm:w-auto sm:text-[15px]">{name}</span>
            </div>
            <ChevronDown aria-hidden size={16} className={'shrink-0 text-muted-foreground group-hover:text-foreground '+(open?'rotate-180':'')}/>
          </div>
          <span className={'mt-1.5 break-words text-sm leading-[1.7] '+(open?'block':'line-clamp-2')}>{entry.summary}</span>
          {!!entry.facts.length && <span className={'mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] '+muted}>
            {entry.facts.map(f=><span key={f}>{f}</span>)}
          </span>}
        </button>
        {open && <div className="mb-4 rounded-lg bg-surface-muted p-3 text-[13px] leading-5">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
            {entry.rows.map(([k,v],i)=><div className="contents" key={i}><dt className={muted}>{k}</dt><dd className="break-words [overflow-wrap:anywhere]">{v}</dd></div>)}
            <dt className={muted}>记录时间</dt><dd>{day(entry.at)} {clock(entry.at)}</dd>
          </dl>
          <details className="mt-2 border-t border-border-muted pt-2">
            <summary className={'cursor-pointer py-1 '+muted}>技术详情</summary>
            {entry.token && <p className="my-2 select-all break-all font-mono text-xs">Token · {entry.token}</p>}
            <pre className="whitespace-pre-wrap break-all text-xs leading-5">{entry.event}{'\n'}{entry.details}</pre>
          </details>
        </div>}
      </div>
    </div>
  </li>
}

function EventLog({events,names,market,setMarket,category,setCategory}:{
  events:EventView[];names:Map<string,string>;market:string;setMarket:(token:string)=>void
  category:Category;setCategory:(category:Category)=>void
}) {
  const matches = events.filter(e=>(!market || e.token===market) && (category==='全部' || e.category===category))
  const groups = new Map<string,EventView[]>()
  for (const e of matches) {
    const date=day(e.at)
    if (!groups.has(date)) groups.set(date,[])
    groups.get(date)!.push(e)
  }
  return <section id="stop-events" className={surface+' scroll-mt-20 self-start'}>
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><History aria-hidden size={18}/>最近事件 <span className={'text-sm font-normal '+muted}>{matches.length}</span></h2>
      <div className="relative min-w-0 max-w-[56%] sm:max-w-full">
        <ListFilter aria-hidden size={15} className="pointer-events-none absolute left-3 top-3.5 text-muted-foreground"/>
        <select aria-label="按市场筛选事件" value={market} onChange={e=>setMarket(e.target.value)}
          className={control+' w-full max-w-full truncate pl-9 pr-2 sm:max-w-[300px]'}>
          <option value="">全部市场</option>
          {Array.from(names,([token,name])=><option key={token} value={token}>{name}</option>)}
        </select>
      </div>
    </div>
    <div className="mt-1 flex items-center justify-between gap-2 border-b border-border px-4 sm:px-5">
      <div className="flex gap-4 sm:gap-6" role="group" aria-label="事件分类">
        {categories.map(c=><button key={c} type="button" aria-pressed={c===category} onClick={()=>setCategory(c)}
          className={'min-h-11 border-b-2 text-sm '+(c===category?'border-[var(--terminal-accent)] font-semibold text-[var(--yes-ink)]':'border-transparent text-muted-foreground hover:text-foreground')}>{c}</button>)}
      </div>
      {(market || category!=='全部') && <button aria-label="清除事件筛选" className={'flex min-h-11 items-center gap-1 text-xs '+muted}
        onClick={()=>{setMarket('');setCategory('全部')}}><X size={15} aria-hidden/><span className="hidden sm:inline">清除筛选</span></button>}
    </div>
    {!matches.length && <p className={'px-4 py-12 text-center text-sm '+muted}>{!events.length?'暂无复核或执行记录':'最近 50 条记录中没有符合条件的事件'}</p>}
    {Array.from(groups,([date,items])=><div key={date}>
      <h3 className={'border-b border-border-muted bg-surface-muted px-4 py-2 text-xs font-medium sm:px-5 '+muted}>记录日期 · {date}</h3>
      <ol>{items.map(e=><EventRow key={e.id} entry={e} name={e.token ? names.get(e.token) || '城市和日期暂缺' : '系统'}/>)}</ol>
    </div>)}
    {!!events.length && <p className={'px-5 py-3 text-center text-xs '+muted}>最近 50 条记录 · 记录时间按设备时区显示，市场日期按城市当地时间显示</p>}
  </section>
}

function Content({data}:{data:Snapshot}) {
  const [category,setCategory] = useState<Category>('全部')
  const [selection,setSelection] = useState('')
  const events = useMemo(()=>data.events.map(describeEvent),[data.events])
  const names = new Map<string,string>()
  const missing = new Map<string,string>()
  for (const p of data.positions) {
    if (hasMarketTitle(p.title,p.token)) names.set(p.token,marketName(p.title,p.token))
  }
  for (const e of events) if (e.token && !names.has(e.token)) {
    if (hasMarketTitle(e.marketTitle,e.token)) names.set(e.token,marketName(e.marketTitle,e.token))
    else if (e.holding || !missing.has(e.token)) missing.set(e.token,e.holding)
  }
  const unknown = Array.from(missing.keys()).filter(t=>!names.has(t))
  const historic = useQueries({queries:unknown.map(token=>queryOptions<{title:string | null;slug?:string} | null>({
    queryKey:['stop-market',token],staleTime:300000,retry:false,
    refetchInterval: query => query.state.data?.title ? false : 300000,
    queryFn:async({signal})=>{
      const r=await fetch('/api/weather-stop-loss/market?token='+encodeURIComponent(token),{signal})
      return r.ok ? await r.json() : null
    },
  }))})
  unknown.forEach((token,i)=>{
    const {data:info,isPending} = historic[i]
    const label = isPending ? '正在查询市场…' : marketName(info?.title ?? undefined,token,missing.get(token),info?.slug)
    names.set(token,label)
  })
  for (const p of data.positions) if (!names.has(p.token)) names.set(p.token,marketName(p.title,p.token))
  const market = names.has(selection) ? selection : ''
  const rank = (p:Position) => attention(p)?0:executing(p)?1:p.state==='reviewing'?2:p.state==='done'?4:3
  const positions = [...data.positions].sort((a,b)=>rank(a)-rank(b))
  const [showAll,setShowAll]=useState(false)
  const counts = [
    {name:'监测持仓',count:positions.filter(p=>p.state!=='done').length,Icon:Layers3,tone:'green'},
    {name:'DSH 复核中',count:positions.filter(p=>p.state==='reviewing').length,Icon:Radar,tone:'blue'},
    {name:'退出处理中',count:positions.filter(executing).length,Icon:ArrowUpRight,tone:'amber'},
    {name:'需关注',count:positions.filter(attention).length,Icon:AlertCircle,tone:'red'},
  ] as const
  function select(token:string) {
    setSelection(market===token?'':token)
    setCategory('全部')
    document.getElementById('stop-events')?.scrollIntoView({block:'start'})
  }
  return <>
    <dl className={surface+' grid grid-cols-2 gap-y-4 py-4 sm:grid-cols-4 sm:py-5'}>
      {counts.map(({name,count,Icon,tone},i)=><div key={name} className={'flex items-center gap-3 px-4 lg:px-6 '+(i%2?'border-l border-border-muted':i?'sm:border-l sm:border-border-muted':'')}>
        <div className={'grid h-10 w-10 shrink-0 place-items-center rounded-xl '+tones[tone]}><Icon size={20} aria-hidden/></div>
        <div><dt className={'text-xs sm:text-[13px] '+muted}>{name}</dt><dd className="mt-0.5 text-2xl font-semibold leading-7">{count}</dd></div>
      </div>)}
    </dl>
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(320px,0.9fr)_minmax(0,1.8fr)]">
      <section className="min-w-0 space-y-3">
        <div className="flex min-h-9 items-center justify-between gap-2">
          <h2 className="text-base font-semibold">持仓概览</h2>
          <a className="text-sm font-medium text-[var(--yes-ink)] lg:hidden" href="#stop-events">跳至最近事件 ↓</a>
        </div>
        {positions.length===0 && <div className={surface+' px-4 py-8 text-center'}>
          <Radar size={25} aria-hidden className="mx-auto mb-3 text-muted-foreground"/>
          <p className="text-sm font-medium">{data.initialized?'当前没有监测持仓':'等待首次持仓扫描'}</p>
          <p className={'mt-1 text-[13px] '+muted}>已移出的持仓仍可在最近事件中查看</p>
        </div>}
        {(showAll?positions:positions.slice(0,4)).map(p=>
          <PositionCard key={p.token} p={p} name={names.get(p.token)!} selected={market===p.token} onSelect={()=>select(p.token)}/>)}
        {positions.length>4 && <button className={control+' w-full'} onClick={()=>setShowAll(!showAll)}>{showAll?'收起持仓':'查看全部 '+positions.length+' 个持仓'}</button>}
      </section>
      <EventLog {...{events,names,market,setMarket:setSelection,category,setCategory}}/>
    </div>
  </>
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
  const [tone,status]=service(data,query.isError)
  return <div className="mx-auto w-full max-w-[1600px] space-y-5 px-3 py-5 tabular-nums sm:px-5 lg:px-8 lg:py-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="flex items-center gap-3"><h1 className="text-2xl font-semibold tracking-tight">持仓止损</h1><Badge tone={tone} text={status}/></div>
        {data && <p className={'mt-1.5 text-[13px] '+muted}>持仓卖一 {data.alertRules.dropMinutes} 分钟内跌 ≥ {data.alertRules.dropCents}¢，或竞争档领先 ≥ {data.alertRules.leadCents}¢ 且连续超过 {data.alertRules.leadMinutes} 分钟，进入警戒。竞争档领先 ≥ {EXIT_RULES.largeLeadCents}¢ 且买一同向确认 {EXIT_RULES.largeSeconds} 秒也可直接进入复核。大幅领先、急跌后领先 ≥ {EXIT_RULES.rapidLeadCents}¢ 并获买一确认 {EXIT_RULES.rapidSeconds} 秒，或警戒后四分钟领先逐步扩大时，DSH 可决定卖出可卖份额的 {data.exitPercent}%。若目标低于最小委托量，改为全卖。全仓仍不足时暂停下单。</p>}
      </div>
      <div className="flex w-full items-center justify-between gap-3 sm:w-auto">
        <p className={'text-[13px] '+muted}>每 10 秒刷新{data?.health && ' · 最近心跳 '+when(data.health.at,Date.now())}</p>
        <button type="button" disabled={query.isFetching} onClick={()=>void query.refetch()} className={control+' disabled:opacity-60'}>
          <RefreshCw size={15} className={query.isFetching?'motion-safe:animate-spin':''} aria-hidden/>刷新
        </button>
      </div>
    </header>
    {query.isError && <p role="alert" className={'rounded-lg p-3 text-sm '+tones.red}>{data?'刷新失败，当前显示上次读取的数据。':'无法读取止损状态，请点击刷新重试。'}</p>}
    {query.isPending && <p role="status" className={surface+' p-8 text-center text-sm text-muted-foreground'}>正在读取持仓与复核记录…</p>}
    {data && <Content data={data}/>}
  </div>
}
