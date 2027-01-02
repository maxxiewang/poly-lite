import React from 'react'
import type { cities } from '@/weather-entry/cities'
import { marketWatchLight } from '@/weather-entry/display-candidate'
import type { MechanicalSignal, WatchedCityDay, WorkerStatus } from '@/weather-entry/status-types'
import { CompactConditionMarks, ConditionDetails, currentConditions, EntryConditions, MechanicalSignalEvidence } from './EntryConditions'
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

function DecisionDetails({ market }: { market: WatchedCityDay }) {
  const { decision, endEvidence: ended } = market
  return ended ? <div className="space-y-1">
    <p className="font-medium">盘口已接近终值</p>
    <p className="font-mono tabular-nums">{ended.label} · 买一 {cents(ended.bid)} · {ended.ask === null ? '无卖盘' : '卖一 ' + cents(ended.ask)}</p>
    <p className="text-muted-foreground">其余 {ended.otherBuckets} 档卖一均 ≤0.1¢ · 连续两次确认</p>
    <p className="text-muted-foreground">确认时间：{time(ended.confirmedAt)} · 策略结束，非交易所结算</p>
  </div> : <div className="space-y-1">
    <p className="font-medium">{translate(decision?.reason ?? market.outcome ?? 'summarized')}</p>
    {decision && <><p>{decision.bucket ?? '—'} · {translate(decision.event)}</p><p className="text-muted-foreground">判断时间：{time(decision.at)}</p></>}
  </div>
}

function LatestDecision({ market, light }: { market: WatchedCityDay | null; light: WatchLight }) {
  const decision = market?.decision
  if (market && showsDayEnded(market, light)) {
    return <div className="flex items-baseline gap-2 whitespace-nowrap text-xs leading-5">
      <span className="inline-flex items-center gap-1.5 font-medium text-rose-700 dark:text-rose-400"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />本日结束</span>
      <HoverDetails label="详情"><DecisionDetails market={market} /></HoverDetails>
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

type SignalStatusProps = {
  market: WatchedCityDay | null
  signal?: MechanicalSignal
  timezone: string
  status: WorkerStatus | null
  unavailable: boolean
}

export function SignalStatus({ market, signal, timezone, status, unavailable }: SignalStatusProps) {
  const light = marketWatchLight(market, status, unavailable)
  return <>
    <EntryConditions market={market} status={status} unavailable={unavailable} />
    {(market || !signal) && <LatestDecision market={market} light={light} />}
    {signal ? <MechanicalSignalEvidence signal={signal} timezone={timezone} />
      : showsDayEnded(market, light) && <p className="text-xs text-muted-foreground">暂无机械信号记录</p>}
  </>
}

type CityRule = Pick<(typeof cities)[number], 'threshold' | 'minutes' | 'tier'>

export function CompactSignalStatus({ market, signal, timezone, status, unavailable, rule }: SignalStatusProps & { rule: CityRule }) {
  const mismatch = market && (market.threshold !== rule.threshold ||
    (market.closest && market.closest.minutes !== rule.minutes) || status?.entrySignalSource !== 'mechanical')
  const light = marketWatchLight(market, status, unavailable)
  const ended = showsDayEnded(market, light)
  const current = ended || mismatch ? null : currentConditions(market, status, unavailable)
  const mode = unavailable || status?.phase !== 'running' || status.ordersEnabled == null
    ? '模式待确认' : status.ordersEnabled ? '机械下单' : '仅监控'
  const cap = status?.maxPrice
  const spread = status?.maxSpreadCents
  const signalAt = signal ? new Date(signal.at) : null
  return <section aria-label="五条条件 / 信号状态" className="space-y-0.5 border-b border-border-muted px-3 py-1.5 text-xs leading-5">
    <div className="flex items-center gap-x-2 whitespace-nowrap">
      <h3 className="min-w-0 truncate font-medium text-muted-foreground">{rule.tier}级 · 五条条件</h3>
      {(market || !signal) && <span className={'inline-flex shrink-0 items-center gap-1 font-medium ' + lightColors[ended ? 'red' : mismatch ? 'yellow' : light.color]}>
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />{ended ? '本日结束' : mismatch ? '策略版本待核对' : light.label}
      </span>}
      {(current || signal || (market && (ended || market.decision))) && <HoverDetails label="详情" className="ml-auto shrink-0">
        <div className="space-y-2">
          {market && (ended || market.decision) && <DecisionDetails market={market} />}
          {current && <ConditionDetails {...current} />}
          {signal && <>
            <MechanicalSignalEvidence signal={signal} timezone={timezone} />
            <p className="text-muted-foreground">买一、卖一和价差取自触发时的盘口复查。观察窗口最低是触发前历史价格窗口的最低记录。</p>
          </>}
        </div>
      </HoverDetails>}
    </div>
    <div className="flex flex-wrap gap-x-2 text-muted-foreground tabular-nums">
      <span>{rule.minutes}分钟 ≥65¢</span>
      <span>{cents(rule.threshold)} ≤ 卖一{cap != null && !unavailable && <> &lt; {cents(cap)}</>}</span>
      <span>买一 &gt;60¢</span>
      {spread != null && !unavailable && <span>价差 ≤{spread}¢</span>}
      <span>{mismatch ? '模式待确认' : mode}</span>
    </div>
    {signal && signalAt ? <div className="flex items-baseline gap-x-1.5 whitespace-nowrap font-medium text-teal-700 dark:text-teal-400">
      <span className="shrink-0">{signal.source === 'signal' ? translate('signal_detected') : '旧日志复查通过'}</span>
      <span className="min-w-0 truncate" title={signal.bucket}>· {signal.bucket}</span>
      <time className="shrink-0 tabular-nums" dateTime={signal.at} title={`${signalAt.toLocaleString('zh-CN', { timeZone: timezone, hour12: false })}（${timezone}）`}>
        · {signalAt.toLocaleTimeString('zh-CN', { timeZone: timezone, hour12: false })}
      </time>
    </div> : current ? <div className="flex flex-wrap items-baseline gap-x-3">
      <CompactConditionMarks conditions={current.conditions} />
      {!unavailable && status?.connected && status.phase === 'running' && current.candidate.ask !== null &&
        <span className="text-muted-foreground">{current.candidate.label} · 卖一 {cents(current.candidate.ask)}</span>}
    </div>
      : ended && <p className="text-muted-foreground">暂无机械信号记录</p>}
  </section>
}
