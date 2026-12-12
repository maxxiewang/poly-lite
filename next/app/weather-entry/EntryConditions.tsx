import React from 'react'
import { HoverDetails } from './HoverDetails'
import { entryConditions } from '@/weather-entry/condition-status'
import type { MechanicalSignal, WatchedCityDay, WorkerStatus } from '@/weather-entry/status-types'
const colors = {pass:'text-teal-700 dark:text-teal-400',fail:'text-amber-700 dark:text-amber-400',unknown:'text-muted-foreground'}
const words = {pass:'通过',fail:'未通过',unknown:'待确认'}
const marks = {pass:'✓',fail:'×',unknown:'—'}
const time = (at:number) => new Date(at).toLocaleString('zh-CN',{hour12:false})
const cents = (p:number) => `${Number((p*100).toFixed(2))}¢`

export function MechanicalSignalEvidence({ signal, timezone }: { signal: MechanicalSignal; timezone: string }) {
  const localTime = new Date(signal.at).toLocaleString('zh-CN', { timeZone: timezone, hour12: false })
  return <div className="mt-1 whitespace-normal text-xs leading-5">
    <div className="font-medium text-teal-700 dark:text-teal-400">
      {signal.source === 'signal' ? '原五条规则已触发' : '原五条规则复查通过（旧日志）'} · {signal.bucket}
    </div>
    <div className="text-muted-foreground"><time dateTime={signal.at} title={timezone}>{localTime}</time>（城市当地）</div>
    <div className="flex flex-wrap gap-x-2 text-muted-foreground">
      {signal.bestAsk !== undefined && <span>卖一 {cents(signal.bestAsk)}</span>}
      {signal.bestBid !== undefined && <span>买一 {cents(signal.bestBid)}</span>}
      {signal.spreadCents !== undefined && <span>价差 {Number(signal.spreadCents.toFixed(2))}¢</span>}
      {signal.historyMinimum !== undefined && <span>前 1 小时最低 {cents(signal.historyMinimum)}</span>}
    </div>
  </div>
}

export function EntryConditions({market,status,unavailable=false,now=Date.now()}:{market:WatchedCityDay|null;status:WorkerStatus|null;unavailable?:boolean;now?:number}) {
  if (!market?.closest || market.consumed || !market.accepting) return null
  const candidate=market.closest
  const available=!unavailable && status?.phase==='running' && status.connected
  const conditions=entryConditions(candidate,market.threshold,status?.maxPrice??null,status?.maxSpreadCents,now,available)
  const failed=conditions.filter(c=>c.state==='fail'), unknown=conditions.filter(c=>c.state==='unknown')
  const low=conditions[1].state==='fail'?candidate.latestBelowFloor:undefined
  return <div className="max-w-xl space-y-1.5 whitespace-normal text-[13px] leading-5">
    {!failed.length && <div className={'font-medium '+(unknown.length?'text-muted-foreground':'text-teal-700 dark:text-teal-400')}>
      {unknown.length?`等待确认：${unknown.map(c=>c.name).join('、')}`:'五条参考检查通过，等待执行复查'}
    </div>}
    <div className="flex flex-wrap gap-x-3 gap-y-1 border-y border-border-muted py-1.5 text-xs" aria-label="五条入场条件">
      {conditions.map(c=><span key={c.name} className={colors[c.state]} title={`${c.rule} · ${c.detail}`}>
        <span aria-hidden="true">{marks[c.state]} </span>{c.name}<span className="sr-only">：{words[c.state]}</span>
      </span>)}
    </div>
    {conditions.filter(c=>c.state!=='pass').map(c=><div key={c.name} className={colors[c.state]}>
      {c.name}：{c.detail} <span className="text-muted-foreground">· 要求 {c.rule}</span>
    </div>)}
    {low&&<div className="font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400">最近低于65¢：{time(low.sourceAt)} · {cents(low.price)}</div>}
    <HoverDetails label="查看五条明细与时间" className="min-h-11 sm:min-h-8">
      <dl className="my-1 space-y-2 border-l-2 border-border-muted bg-surface-muted px-3 py-2">
        {conditions.map(c=><div key={c.name}>
          <dt className="font-medium">{c.name} · {c.rule} <span className={colors[c.state]}>{words[c.state]}</span></dt>
          <dd className="text-muted-foreground">{c.detail}</dd>
        </div>)}
      </dl>
      {candidate.belowFloorSamples?.length&&conditions[1].state==='fail'?<details>
        <summary className="min-h-8 cursor-pointer py-1">查看全部 {candidate.belowFloorSamples.length} 条未达标历史记录</summary>
        <ul className="max-h-48 overflow-y-auto py-1 text-muted-foreground">
          {candidate.belowFloorSamples.map(s=><li key={s.sampleAt}>原始价格时间 {time(s.sourceAt)} · {cents(s.price)}</li>)}
        </ul>
      </details>:null}
      <p className="text-muted-foreground">历史更新：{candidate.historyFetchedAt?time(candidate.historyFetchedAt):'待读取'}<br/>
        买一 / 价差复查：{candidate.bookCheck?time(candidate.bookCheck.fetchedAt):'待读取'}</p>
      <p className="text-muted-foreground">买一和价差每15秒复查；超过30秒显示待确认。实际下单前重新检查，不以页面状态代替执行结果。</p>
    </HoverDetails>
  </div>
}
