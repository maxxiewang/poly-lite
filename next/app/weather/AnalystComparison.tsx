'use client'
import { useEffect, useState } from 'react'
import { ChevronRight, Clock } from 'lucide-react'
import { toast } from 'sonner'
import { weatherCities } from './cities'
import type { CityDayRecord } from '@/weather-analysts/record'
import { opportunityEnded, runLabel } from '@/weather-analysts/run-label'
import { StatusPill } from './weather-ui'

type Data = { stopped: boolean; record: CityDayRecord | null; online: boolean; worker: { error: string | null } | null }
type Run = CityDayRecord['analysts']['dsh'][number]
type Completed = Extract<Run['outcome'], { status: 'completed' }>

const SECTION_PATTERN = /【\s*([1-6])\s*([^】]{0,24})】/g

function splitSections(value: string) {
  const matches = Array.from(value.matchAll(SECTION_PATTERN))
  if (matches.length < 2) return null
  const preamble = value.slice(0, matches[0].index ?? 0).trim()
  return matches.map((match, index) => {
    const body = value.slice((match.index ?? 0) + match[0].length, matches[index + 1]?.index ?? value.length).trim()
    return {
      index: Number(match[1]),
      title: match[2].trim(),
      body: index === 0 && preamble ? `${preamble}\n${body}` : body,
    }
  })
}

function gapParts(value: string) {
  const match = value.match(/^\[?\s*(P[0-2])\s*\]?\s*[·:：-]?\s*(.*)$/i)
  if (!match) return { label: null, text: value, tone: 'neutral' as const }
  return {
    label: match[1].toUpperCase(),
    text: match[2],
    tone: match[1].toUpperCase() === 'P0' ? 'danger' as const : match[1].toUpperCase() === 'P1' ? 'warn' as const : 'neutral' as const,
  }
}

function runTone(run: Run) {
  if (run.outcome.status === 'completed') return run.outcome.phase === '数据不足' ? 'warn' as const : 'ok' as const
  return run.outcome.status === 'failed' ? 'danger' as const : 'warn' as const
}

function RunBadge({run}: {run: Run}) {
  const label = runLabel(run)
  return label ? <StatusPill tone={label === '机会已结束' ? 'danger' : runTone(run)}>{label}</StatusPill> : null
}

export function AnalystComparison({ cityId, date, timezone }: { cityId: number; date: string; timezone: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [stopping, setStopping] = useState(false)
  const stopped = data?.stopped
  async function stopToday() {
    const name = weatherCities.find(item => item.id === cityId)?.nameCn
    if (!window.confirm(`${name} · ${date}（当地）\n确认停止今日 DSH 分析？当日不再自动唤醒或重试，次日恢复。已发出的请求可能仍会消耗 Token。持仓止损不受影响。`)) return
    setStopping(true)
    try {
      const response = await fetch(`/api/weather-analysts/${cityId}?date=${date}`, {
        method: 'POST', headers: { 'X-DSH-Action': 'stop' }, signal: AbortSignal.timeout(15000),
      })
      if (response.status === 409) return toast.error('当地市场日已变化，请刷新天气卡片')
      if (!response.ok || !(await response.json()).stopped) throw new Error()
      setData(previous => previous && { ...previous, stopped: true })
    } catch {
      toast.error('无法确认 DSH 是否已停止，请刷新核对')
    } finally {
      setStopping(false)
    }
  }
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let lastCompletedId: string | null | undefined
    setData(null)
    setError(false)
    async function refresh() {
      try {
        const response = await fetch(`/api/weather-analysts/${cityId}?date=${date}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          cache: 'no-store',
        })
        if (!response.ok) throw new Error()
        const next: Data = await response.json()
        if (!controller.signal.aborted) {
          const latest = next.record?.analysts.dsh.findLast(run => run.outcome.status === 'completed')
          if (!next.stopped && lastCompletedId !== undefined && latest && latest.id !== lastCompletedId
              && latest.outcome.status === 'completed' && latest.outcome.attention) {
            const city = weatherCities.find(item => item.id === cityId)?.nameCn
            toast.warning(city ? city + ' · DSH 提醒' : 'DSH 提醒', {
              id: 'dsh-' + latest.id,
              description: latest.outcome.attention.focus,
            })
          }
          lastCompletedId = latest?.id ?? null
          setData(previous => previous?.stopped ? { ...next, stopped: true } : next)
          setError(false)
        }
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 15000)
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [cityId, date])
  const runs = data?.record?.analysts.dsh ?? []
  const last = runs.at(-1)
  const time = (utc: string) =>
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(utc))
  const result = last?.outcome
  const plan = result?.status === 'completed' ? result.nextReview : null
  const attention = result?.status === 'completed' ? result.attention : undefined
  const activeWatches = result?.status === 'completed' ? result.marketWatches?.filter(item => item.expiresAt > Date.now()).length : 0
  const triggers = plan?.wakeEarlierIf.map(key => key === 'METAR' ? '新机场报文' : key === 'LEADER' ? '领先档变化' : key)
  let waiting = '尚未介入'
  if (last?.trigger === 'settlement' && result?.status === 'completed') waiting = '已结算归档'
  else if (result?.status === 'running' && last) waiting = time(last.wokeAt) + ' 开始 · 尚未写入结果'
  else if (result?.status === 'failed') waiting = time(new Date(Date.parse(result.finishedAt) + 300000).toISOString()) + ' 起可重试'
  else if (plan) waiting = (Date.now() > Date.parse(plan.dueAt) ? '预约已到，尚无新记录 · ' : '预约复看 · ') + time(plan.dueAt) + (triggers?.length ? '，提前触发：' + triggers.join('、') : '')
  else if (result?.status === 'completed' && opportunityEnded(result)) waiting = '已停止例行复看 · 仅在盘口重新打开机会或出现实测冲突等新证据时复看'
  else if (result?.status === 'completed') waiting = '等待盘口事件或结算' + (result.wakeOn?.length ? ' · 已订阅 ' + result.wakeOn.join('、') : '')
  if (stopped) waiting = '已人工停止今日 DSH · 当地次日恢复'
  const online = !error && data?.online
  const lightColor = online ? 'bg-green-600 dark:bg-green-400'
    : data || error ? 'bg-red-600 dark:bg-red-400' : 'bg-slate-400'
  const lightLabel = error ? '后台状态读取失败' : !data ? '正在读取后台状态'
    : !online ? '后台离线' : data.worker?.error ? '后台在线 · ' + data.worker.error : '后台在线'
  return (
    <details className="group/panel border-b border-border-muted text-sm">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-1.5 hover:bg-surface-muted [&::-webkit-details-marker]:hidden">
        <span className="analysis-heading flex items-center gap-1.5" title={lightLabel} data-health={error || (data && (!online || data.worker?.error)) ? 'error' : online ? 'online' : 'pending'}>
          <ChevronRight size={13} className="shrink-0 text-subtle-foreground transition-transform group-open/panel:rotate-90" />
          <span className="analysis-title font-semibold text-teal-700 dark:text-teal-400">分析对照</span>
          <span role="img" aria-label={lightLabel} title={lightLabel}
            className={`analysis-dot inline-block h-2.5 w-2.5 shrink-0 rounded-full ${lightColor}`} />
        </span>
        <span className="flex flex-wrap items-center gap-1.5" role="status" aria-atomic="true">
          {!stopped && last && <RunBadge run={last} />}
          {!stopped && attention && <StatusPill tone="warn">DSH 提醒</StatusPill>}
          {data && !stopped && last?.trigger !== 'settlement' && <button type="button" disabled={stopping}
            onClick={event => { event.preventDefault(); void stopToday() }}
            className="inline-flex min-h-8 items-center rounded-sm border border-border px-2 text-xs font-medium text-muted-foreground hover:bg-surface hover:text-foreground disabled:opacity-60">
            {stopping ? '正在停止…' : '停止今日 DSH'}
          </button>}
        </span>
        {data && <span className="basis-full text-[12px] text-muted-foreground">
          {last && <>最近记录 {time(last.wokeAt)} · </>}{waiting}{!stopped && !!activeWatches && ` · ${activeWatches} 项盘口监控`}
        </span>}
      </summary>
      <div className="px-3 pb-2">
        {!last && data && <p className="py-2 text-[13px] text-muted-foreground">当天尚无分析记录</p>}
        {[...runs].reverse().map((run) => (
          <details key={run.id} className="group/run my-1.5 overflow-hidden rounded-sm border border-border-muted">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5 hover:bg-surface-muted [&::-webkit-details-marker]:hidden">
              <ChevronRight size={13} className="shrink-0 text-subtle-foreground transition-transform group-open/run:rotate-90" />
              <span className="font-mono text-[12px] tabular-nums text-subtle-foreground">{time(run.wokeAt)}</span>
              <span className="text-[12px] text-muted-foreground">{run.reason}</span>
              <span className="ml-auto">
                <RunBadge run={run} />
              </span>
            </summary>
            <div className="border-t border-border-muted bg-surface-muted/30 px-2.5 py-2">
              {run.marketAlerts?.length ? (
                <details className="mb-2 text-[12px] leading-5 text-muted-foreground">
                  <summary className="cursor-pointer font-semibold text-foreground">唤醒证据</summary>
                  <ul className="mt-1 space-y-2">
                    {run.marketAlerts.map((alert, index) => (
                      <li key={index} className="break-words border-l-2 border-border-muted pl-2">
                        <p>{time(new Date(alert.detectedAt).toISOString())} · {alert.label} · {alert.kind}</p>
                        {alert.detail && <p>{alert.detail}</p>}
                        {alert.quotes.map((quote, quoteIndex) => (
                          <p key={quoteIndex}>
                            {time(new Date(quote.at).toISOString())} · {quote.label}
                            {' · 买一 '}{quote.bid === null ? '无报价' : `${quote.bid}¢`}
                            {' · 卖一 '}{quote.ask === null ? '无报价' : `${quote.ask}¢`}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {run.outcome.status === 'running' ? (
                <p className="text-[13px] text-muted-foreground">执行中</p>
              ) : run.outcome.status === 'failed' ? (
                <p className="text-[13px] leading-5 text-rose-700 dark:text-rose-400">{run.outcome.error}</p>
              ) : (
                <CompletedRun outcome={run.outcome} time={time} current={!stopped && run.id === last?.id} />
              )}
            </div>
          </details>
        ))}
      </div>
    </details>
  )
}

function CompletedRun({ outcome, time, current }: { current: boolean; outcome: Completed; time: (utc: string) => string }) {
  const ended = opportunityEnded(outcome)
  const sections = splitSections(outcome.judgment)
  const overdue = current && outcome.nextReview ? Date.parse(outcome.nextReview.dueAt) < Date.now() : false
  return (
    <>
      {outcome.phase && !(ended && outcome.entryDecision) && <p className={ended ? "mb-2 text-sm text-rose-700 dark:text-rose-400" : "mb-2 text-sm text-muted-foreground"}>分析阶段 · {outcome.phase}</p>}
      {outcome.entryDecision && <div className="mb-2 text-sm">
        <strong className={ended ? 'text-rose-700 dark:text-rose-400' : undefined}>{ended ? '本轮判断 · 机会已结束' : outcome.entryDecision.action === 'BUY_YES'
          ? `本轮建议 · 买入 ${outcome.entryDecision.label} YES · 下单截止 ${time(outcome.entryDecision.expiresAt)}`
          : '本轮建议 · 等待'}</strong>
        <p>{outcome.entryDecision.reason}</p>
        {outcome.entryDecision.action === 'BUY_YES' && <p>失效条件 · {outcome.entryDecision.invalidation}</p>}
      </div>}
      {outcome.attention && (
        <dl className="mb-2 space-y-1 rounded-sm border border-border-muted bg-surface p-2.5 text-[13px] leading-5">
          <div><dt className="inline font-semibold">原判断 </dt><dd className="inline">{outcome.attention.before}</dd></div>
          <div><dt className="inline font-semibold">新证据 </dt><dd className="inline">{outcome.attention.evidence}</dd></div>
          <div><dt className="inline font-semibold">现在关注 </dt><dd className="inline">{outcome.attention.focus}</dd></div>
        </dl>
      )}
      {sections ? (
        <div className="space-y-1.5">
          {sections.map((section, index) => (
            <div key={`${section.index}-${index}`} className="rounded-sm border border-border-muted bg-surface p-2.5">
              <div className="mb-1 flex items-center gap-1.5">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-teal-600 font-mono text-[10px] font-bold text-white dark:bg-teal-500 dark:text-slate-950">
                  {section.index}
                </span>
                <span className="text-[12px] font-semibold text-foreground">{section.title}</span>
              </div>
              <p className="whitespace-pre-line text-[13px] leading-5 text-muted-foreground">{section.body}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="whitespace-pre-line text-[13px] leading-5 text-muted-foreground">{outcome.judgment}</p>
      )}
      {outcome.evidence.length > 0 && (
        <div className="mt-2">
          <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-subtle-foreground">证据</p>
          <ul className="space-y-1">
            {outcome.evidence.map((item, index) => (
              <li key={index} className="border-l-2 border-teal-600/30 pl-2 text-[12px] leading-5 text-muted-foreground">
                {item.fact}
              </li>
            ))}
          </ul>
        </div>
      )}
      {outcome.gaps.length > 0 && (
        <div className="mt-2">
          <p className="mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-subtle-foreground">缺口</p>
          <ul className="space-y-1">
            {outcome.gaps.map((gap, index) => {
              const parts = gapParts(gap)
              return (
                <li key={index} className="flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground">
                  {parts.label && <StatusPill tone={parts.tone}>{parts.label}</StatusPill>}
                  <span>{parts.text}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <div className="mt-2 rounded-sm border border-teal-700/20 bg-teal-50/60 px-2 py-1.5 dark:border-teal-400/20 dark:bg-teal-400/5">
        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-teal-700 dark:text-teal-400">下一步</p>
        <p className="text-[13px] leading-5 text-foreground">{outcome.nextAction}</p>
      </div>
      {!!outcome.marketWatches?.length && (
        <ul className="mt-1.5 space-y-1 text-[12px] leading-5 text-muted-foreground">
          {outcome.marketWatches.map(({ condition, expiresAt }, index) => (
            <li key={index}>
              {condition.leader}{'challenger' in condition && ` − ${condition.challenger}`} 的{condition.side === 'bid' ? '买一' : '卖一'}
              {'challenger' in condition ? `差 ≤ ${condition.maxGapCents}` : `保持在 ${condition.minCents}–${condition.maxCents}`}¢，持续 {condition.holdSeconds} 秒 · {time(new Date(expiresAt).toISOString())} 到期
            </li>
          ))}
        </ul>
      )}
      {outcome.nextReview && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
          <Clock size={12} className="text-subtle-foreground" />
          <span className="font-mono tabular-nums">{time(outcome.nextReview.dueAt)}</span>
          <span>{outcome.nextReview.purpose}</span>
          {overdue && <StatusPill tone="danger">已到期</StatusPill>}
        </div>
      )}
    </>
  )
}
