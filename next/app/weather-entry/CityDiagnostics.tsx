'use client'
import {useEffect,useRef,useState} from 'react'
import {cities} from '@/weather-entry/strategy'
import {entryConditions} from '@/weather-entry/condition-status'
import type {DashboardData,EntryEvent,WatchedCityDay} from '@/weather-entry/status-types'
import {translate} from './diagnostic-labels'
import {diagnosticTimeline} from '@/weather-entry/diagnostic-timeline'
import {MechanicalSignalEvidence} from './EntryConditions'
const button='inline-flex min-h-11 items-center justify-center border border-border px-3 text-sm hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600 disabled:opacity-40'
const cents=(p:unknown)=>typeof p==='number'?`${+(p*100).toFixed(2)}¢`:'—'
const tint={pass:'text-teal-700 dark:text-teal-400',fail:'text-amber-700 dark:text-amber-400',unknown:'text-muted-foreground'}

export function CityDiagnostics({cityId,day,title,onClose}:{cityId:number;day:string;title:string;summary:WatchedCityDay|null;onClose:()=>void}) {
 const dialog=useRef<HTMLDialogElement>(null)
 const [data,setData]=useState<DashboardData|null>(null),[error,setError]=useState(false)
 const [older,setOlder]=useState<EntryEvent[]>([]),[more,setMore]=useState<boolean|null>(null),[loading,setLoading]=useState(false),[olderError,setOlderError]=useState(false)
 const [now,setNow]=useState(Date.now()),[tab,setTab]=useState<'city'|'service'>('city')
 const zone=cities.find(c=>c.id===cityId)?.timezone??'UTC'
 const time=(at:unknown)=>typeof at==='string'||typeof at==='number'?new Date(at).toLocaleString('zh-CN',{timeZone:zone,hour12:false}):'—'
 const query=new URLSearchParams({city:String(cityId),day,detail:'1'}).toString()
 useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null,overflow=document.body.style.overflow
  dialog.current?.showModal();document.body.style.overflow='hidden'
  return()=>{document.body.style.overflow=overflow;previous?.focus()}
 },[])
 useEffect(()=>{
  let disposed=false,active:AbortController|null=null
  async function refresh(){
   if(active||document.hidden)return
   const controller=new AbortController();active=controller
   const timeout=setTimeout(()=>controller.abort(),6000)
   try{
    const r=await fetch('/api/weather-entry/status?'+query,{cache:'no-store',signal:controller.signal})
    if(!r.ok)throw new Error('unavailable')
    const d=await r.json() as DashboardData
    if(!disposed){setData(d);setError(false)}
   }catch{if(!disposed)setError(true)}finally{clearTimeout(timeout);active=null}
  }
  void refresh();const timer=setInterval(refresh,15000),clock=setInterval(()=>setNow(Date.now()),1000)
  document.addEventListener('visibilitychange',refresh)
  return()=>{disposed=true;active?.abort();clearInterval(timer);clearInterval(clock);document.removeEventListener('visibilitychange',refresh)}
 },[query])
 const status=data?.status,market=status?.markets.find(m=>m.cityId===cityId&&m.day===day),order=data?.orders[0]
 const signal=data?.mechanicalSignals?.[`${cityId}:${day}`]
 const age=data?.asOf?now-Date.parse(data.asOf):Infinity
 const stale=!Number.isFinite(age)||age>30000||age < -1000
 const healthy=!error&&!stale&&status?.phase==='running'&&status.connected
 const health=error?'状态接口读取失败':stale?'状态快照已过期／未收到':status?.phase!=='running'?translate(status?.phase):!status.connected?'盘口连接断开':'运行中 · 盘口已连接'
 const checks=market?.closest?entryConditions(market.closest,market.threshold,status?.maxPrice??null,status?.maxSpreadCents,now,!!healthy&&market.accepting):[]
 const events=Array.from(new Map([...(data?.events??[]),...older].map(e=>[e.id,e])).values()).sort((a,b)=>b.id-a.id)
 async function loadMore(){
  if(loading||!events.length)return
  setLoading(true);setOlderError(false)
  try{
   const r=await fetch('/api/weather-entry/status?'+query+'&before='+events.at(-1)!.id,{cache:'no-store',signal:AbortSignal.timeout(6000)})
   if(!r.ok)throw new Error('unavailable')
   const d=await r.json() as DashboardData
   setOlder(previous=>[...previous,...d.events]);setMore(d.hasMoreEvents)
  }catch{setOlderError(true)}finally{setLoading(false)}
 }
 const rows=tab==='city'?events:data?.serviceEvents??[]
 const timeline=diagnosticTimeline(rows)
 const firstReady=events.filter(e=>e.event==='pre_submit'&&e.fields.reason==='ready').at(-1)
 return <dialog ref={dialog} onClick={e=>{
  if(e.target!==e.currentTarget)return
  const r=e.currentTarget.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose()
 }} onCancel={e=>{e.preventDefault();onClose()}} aria-labelledby="entry-diagnostic-title"
  className="fixed inset-0 m-0 h-dvh max-h-dvh w-full max-w-none overflow-y-auto border-0 bg-background p-0 text-foreground backdrop:bg-black/40 sm:left-auto sm:ml-auto sm:w-[min(900px,90vw)] sm:border-l sm:border-border">
  <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border bg-surface p-4">
   <div><h2 id="entry-diagnostic-title" className="font-semibold">{title} · {day} · 下单诊断</h2><p className="mt-1 text-xs text-muted-foreground">城市当地时间 · {zone} · 每15秒刷新</p></div>
   <button className={button} onClick={onClose}>关闭</button>
  </header>
  <div className="space-y-5 p-4">
   <section className="border border-border bg-surface p-3" aria-label="生产服务状态">
    <p role="status" className={'font-medium '+(healthy?tint.pass:tint.fail)}>{health}</p>
    <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
     {[
      ['状态更新时间',time(data?.asOf)],['最近盘口消息',time(status?.lastMessageAt)],['最近市场扫描',time(status?.lastDiscoveryAt)],
      ['执行中 / 订阅档位',status?`${status.inFlight} / ${status.subscribedAssets}`:'—'],['代码版本',status?.codeVersion?.slice(0,12)??'旧版未上报'],
      ['日志线程',status?.diagnostics?(status.diagnostics.available?'可用':'不可用'):'旧版未上报'],
      ['日志排队 / 丢弃 / 失败',status?.diagnostics?`${status.diagnostics.pending} / ${status.diagnostics.dropped} / ${status.diagnostics.failed}`:'—']
     ].map(([name,value])=><div key={name}><dt className="text-muted-foreground">{name}</dt><dd className="mt-1 break-words font-mono">{value}</dd></div>)}
    </dl>
    <p className="mt-3 break-all text-xs text-muted-foreground">运行编号：{status?.runId??'—'}</p>
    {!!status?.diagnostics&&(status.diagnostics.dropped>0||status.diagnostics.failed>0||!status.diagnostics.available)&&<p className={'mt-2 text-sm '+tint.fail}>本次运行存在日志降级或遗漏，时间线可能不完整。</p>}
    <p className="mt-2 text-xs text-muted-foreground">以上为整个入场服务的当前状态；不是所选历史日期的运行状态。连接正常不等于订单一定可提交。</p>
   </section>
   <section><h3 className="mb-2 font-medium">当前候选与五条条件</h3>
    {signal&&<MechanicalSignalEvidence signal={signal} timezone={zone}/>}
    {market?.consumed?<p className="text-sm">当前城市日已占用或结束；以订单账本和时间线判断是否实际发单。</p>:checks.length?<>
     <p className="mb-2 text-sm">{market?.closest?.label} · 卖一 {cents(market?.closest?.ask)}</p>
     <ul className="divide-y divide-border border-y border-border">{checks.map(c=><li key={c.name} className="py-2 text-sm"><div className="flex justify-between gap-2"><span>{c.name} · {c.rule}</span><strong className={tint[c.state]}>{c.state==='pass'?'✓ 通过':c.state==='fail'?'× 未通过':'— 待确认'}</strong></div><p className="mt-1 text-xs text-muted-foreground">{c.detail}</p></li>)}</ul>
     {market?.closest?.latestBelowFloor&&<p className={'mt-2 text-sm '+tint.fail}>当前窗口最近低于65¢：{time(market.closest.latestBelowFloor.sourceAt)} · {cents(market.closest.latestBelowFloor.price)}</p>}
     <p className="mt-2 text-xs text-muted-foreground">这是最新快照的参考检查；真实提交结果见账本与时间线。历史价格更新：{time(market?.closest?.historyFetchedAt)}；买一／价差更新：{time(market?.closest?.bookCheck?.fetchedAt)}。</p>
    </>:<p className="text-sm text-muted-foreground">当前没有该城市日的候选快照；请查看历史时间线。无快照不代表未满足条件。</p>}
   </section>
   <section className="border-y border-border py-3"><h3 className="font-medium">订单账本</h3><p className="mt-2 text-sm">{order?translate(order.details?.fill??order.status):'未查到该城市日的订单占位记录'}</p>
    {order&&<p className="mt-1 break-all font-mono text-xs">订单ID：{order.orderId??'尚无回执'} · {time(order.updatedAt)}</p>}
    <p className="mt-1 text-xs text-muted-foreground">占位／排队不代表已发出；收到回执不代表已成交。未知结果需等待核对。</p>
   </section>
   <section>
    <div className="flex flex-wrap items-center gap-2"><h3 className="mr-auto font-medium">关键时间线</h3><a className={button} href={'/api/weather-entry/status?'+query+'&download=1'} download>下载诊断</a></div>
    <p className="my-2 text-xs text-muted-foreground">近期数据库镜像：{data?.coverage?.count??0}条，{time(data?.coverage?.earliest)} — {time(data?.coverage?.latest)}。下载包含保留的城市记录及相关服务记录，不等于完整30天归档。</p>
    <p className="mb-2 text-xs text-muted-foreground">已加载 {events.length} 条城市事件；其中最早五条检查通过：{firstReady?time(firstReady.at):'暂无记录'}（不一定是全天首次）。</p>
    <div className="mb-3 flex gap-2"><button className={button} aria-pressed={tab==='city'} onClick={()=>setTab('city')}>城市下单</button><button className={button} aria-pressed={tab==='service'} onClick={()=>setTab('service')}>相关服务事件</button></div>
    {tab==='service'&&<p className="mb-2 text-xs text-muted-foreground">所选城市日志涉及的运行编号下，最近100条启动、停止和连接事件；可能跨日期。</p>}
    <ol className="divide-y divide-border border-y border-border">{timeline.map(({row,count,earliest})=><li key={row.id} className="py-3 text-sm">
     <p className="font-medium">{translate(row.event)}{(row.fields.reason??row.fields.errorCategory)!==undefined?' · '+translate(row.fields.reason??row.fields.errorCategory):''}</p>
     {count>1&&<p className="mt-1 text-xs text-muted-foreground">已加载记录中同类事件 {count} 次 · {time(earliest)} — {time(row.at)}；下方为最近一次明细。</p>}
     <p className="mt-1 font-mono text-xs text-muted-foreground">{time(row.at)}{typeof row.fields.bucket==='string'?' · '+row.fields.bucket:''}</p>
     <div className="mt-1 flex flex-wrap gap-x-4 text-xs">{[['买一',row.fields.bestBid],['卖一',row.fields.bestAsk??row.fields.triggerAsk],['历史最低',row.fields.historyMinimum]].filter(([,v])=>typeof v==='number').map(([name,v])=><span key={String(name)}>{String(name)} {cents(v)}</span>)}{typeof row.fields.spreadCents==='number'&&<span>价差 {+row.fields.spreadCents.toFixed(2)}¢</span>}</div>
     {Array.isArray(row.fields.checks)&&<details className="mt-1"><summary className="cursor-pointer py-2 text-teal-700 dark:text-teal-400">查看各档等待原因</summary><ul className="space-y-2">{row.fields.checks.map((raw:unknown,i:number)=>{const c=raw as Record<string,unknown>;const low=c.latestBelowFloor as {sourceAt:number;price:number}|undefined;return <li key={i} className="text-xs">{String(c.bucket)} · {translate(c.reason)} · 卖一 {cents(c.ask)}{typeof c.historySamples==='number'&&` · 历史 ${c.historySamples}/${c.minutes ?? 60} · 最低 ${cents(c.historyMinimum)}`}{low&&<p>最近不合格：{time(low.sourceAt)} · {cents(low.price)}</p>}</li>})}</ul></details>}
     {typeof row.fields.attemptId==='string'&&<p className="mt-1 break-all text-xs text-muted-foreground">尝试编号 {row.fields.attemptId}</p>}
     <details className="mt-1"><summary className="cursor-pointer py-2 text-xs text-muted-foreground">原始记录</summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all bg-surface-muted p-2 text-xs">{JSON.stringify(row,null,2)}</pre></details>
    </li>)}</ol>
    {!timeline.length&&<p className="py-3 text-sm text-muted-foreground">{!data?'正在读取…':rows.length?'当前加载范围暂无关键结果；可加载更早记录或下载完整阶段记录。':'当前没有保留记录；不能据此判断未触发。'}</p>}
    {tab==='city'&&(more??data?.hasMoreEvents)&&<button className={button+' mt-3'} disabled={loading} onClick={()=>void loadMore()}>{loading?'正在读取…':'加载更早记录'}</button>}
    {olderError&&<p role="alert" className={tint.fail}>更早记录读取失败，请重试。</p>}
   </section>
  </div>
 </dialog>
}
