import React from 'react'
import { marketWatchLight } from '@/weather-entry/display-candidate'
import type { MechanicalSignal, WatchedCityDay, WorkerStatus } from '@/weather-entry/status-types'
import { EntryConditions, MechanicalSignalEvidence } from './EntryConditions'
import { HoverDetails } from './HoverDetails'
import { translate } from './diagnostic-labels'

const cents = (value: number | null) => value === null ? '—' : Number((value * 100).toFixed(2)) + '¢'
const time = (value: number | string) => new Date(value).toLocaleString('zh-CN', { hour12: false })
type WatchLight = ReturnType<typeof marketWatchLight>
const lightColors: Record<WatchLight['color'], string> = {
  green: 'text-emerald-700 dark:text-emerald-400',
  yellow: 'text-amber-700 dark:text-amber-400',
  red: 'text-rose-700 dark:text-rose-400',
  gray: 'text-muted-foreground',
}

export function showsDayEnded(market: WatchedCityDay | null, light: WatchLight) {
  return Boolean(market?.endEvidence) || light.label === '本日结束'
}

function LatestDecision({ market, light }: { market: WatchedCityDay | null; light: WatchLight }) {
  const decision = market?.decision
  if (showsDayEnded(market, light)) {
    const ended = market?.endEvidence
    return <div className="flex items-baseline gap-2 whitespace-nowrap text-xs leading-5">
      <span className="inline-flex items-center gap-1.5 font-medium text-rose-700 dark:text-rose-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />本日结束</span>
      <HoverDetails label="详情">
        {ended ? <div className="space-y-1">
          <p className="font-medium">盘口已接近终值</p>
          <p className="font-mono tabular-nums">{ended.label} · 买一 {cents(ended.bid)} · {ended.ask === null ? '无卖盘' : '卖一 ' + cents(ended.ask)}</p>
          <p className="text-muted-foreground">其余 {ended.otherBuckets} 档卖一均 ≤0.1¢ · 连续两次确认</p>
          <p className="text-muted-foreground">确认时间：{time(ended.confirmedAt)} · 策略结束，非交易所结算</p>
        </div> : <div className="space-y-1">
          <p className="font-medium">{translate(decision?.reason ?? market?.outcome ?? 'summarized')}</p>
          {decision && <><p>{decision.bucket ?? '—'} · {translate(decision.event)}</p><p className="text-muted-foreground">判断时间：{time(decision.at)}</p></>}
        </div>}
      </HoverDetails>
    </div>
  }
  return <>
    <div className="flex flex-wrap items-baseline gap-x-2">
      {(!market?.closest || market.consumed || !market.accepting) && <span className={'inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ' + lightColors[light.color]}>
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" /><span className="sr-only">当前状态 </span>{light.label}
      </span>}
      {decision && <span className="min-w-0 break-words"><span className="text-muted-foreground">上次信号检查：</span>{translate(decision.event)} · {translate(decision.reason)}</span>}
      {!decision && market?.outcome && translate(market.outcome) !== light.label && <span>{translate(market.outcome)}</span>}
    </div>
    {decision && <div className="text-xs text-muted-foreground">{decision.bucket ?? '—'} · 判断时间：{time(decision.at)}</div>}

  </>
}

export function SignalStatus({ market, signal, timezone, status, unavailable }: {
  market: WatchedCityDay | null
  signal?: MechanicalSignal
  timezone: string
  status: WorkerStatus | null
  unavailable: boolean
}) {
  const light = marketWatchLight(market, status, unavailable)
  return <>
    <EntryConditions market={market} status={status} unavailable={unavailable} />
    {(market || !signal) && <LatestDecision market={market} light={light} />}
    {signal ? <MechanicalSignalEvidence signal={signal} timezone={timezone} />
      : showsDayEnded(market, light) && <p className="text-xs text-muted-foreground">暂无原五条规则的触发记录</p>}
  </>
}
