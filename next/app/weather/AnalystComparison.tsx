'use client'
import { useEffect, useState } from 'react'
import { ChevronRight, Clock } from 'lucide-react'
import type { CityDayRecord } from '@/weather-analysts/record'
import { StatusPill } from './weather-ui'

type Data = { record: CityDayRecord | null; online: boolean; worker: { error: string | null } | null }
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

function runLabel(run: Run) {
  if (run.outcome.status === 'completed') return run.outcome.phase
  return run.outcome.status === 'failed' ? '失败' : '执行中'
}

export function AnalystComparison({ cityId, date, timezone }: { cityId: number; date: string; timezone: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    setData(null)
    setError(false)
    async function refresh() {
      try {
        const response = await fetch(`/api/weather-analysts/${cityId}?date=${date}`, {
          signal: controller.signal,
          cache: 'no-store',
        })
        if (!response.ok) throw new Error()
        const next = await response.json()
        if (!controller.signal.aborted) {
          setData(next)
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
  const triggers = plan?.wakeEarlierIf.map(key => key === 'METAR' ? '新机场报文' : key === 'LEADER' ? '领先档变化' : key)
  let waiting = '等待首轮记录'
  if (last?.trigger === 'settlement' && result?.status === 'completed') waiting = '已结算归档'
  else if (result?.status === 'running' && last) waiting = time(last.wokeAt) + ' 开始 · 尚未写入结果'
  else if (result?.status === 'failed') waiting = time(new Date(Date.parse(result.finishedAt) + 300000).toISOString()) + ' 起可重试'
  else if (plan) waiting = (Date.now() > Date.parse(plan.dueAt) ? '预约已到，尚无新记录 · ' : '预约复看 · ') + time(plan.dueAt) + (triggers?.length ? '，提前触发：' + triggers.join('、') : '')
  else if (result?.status === 'completed') waiting = '已暂停定时复看 · 等新机场报文、领先档变化或结算'
  const status = error
    ? { text: '状态读取失败', tone: 'danger' as const }
    : !data
      ? { text: '正在读取…', tone: 'neutral' as const }
      : !data.online
        ? { text: '后台未连接', tone: 'warn' as const }
        : data.worker?.error
          ? { text: data.worker.error, tone: 'danger' as const }
          : { text: '后台在线', tone: 'ok' as const }
  return (
    <details className="group/panel border-b border-border-muted text-sm">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-1.5 hover:bg-surface-muted [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-1.5">
          <ChevronRight size={13} className="shrink-0 text-subtle-foreground transition-transform group-open/panel:rotate-90" />
          <span className="font-semibold text-teal-700 dark:text-teal-400">分析对照</span>
        </span>
        <span role="status" aria-live="polite">
          <StatusPill tone={status.tone}>{status.text}</StatusPill>
        </span>
        {data && <span className="basis-full text-[12px] text-muted-foreground">
          {last && <>最近记录 {time(last.wokeAt)} · </>}{waiting}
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
                <StatusPill tone={runTone(run)}>{runLabel(run)}</StatusPill>
              </span>
            </summary>
            <div className="border-t border-border-muted bg-surface-muted/30 px-2.5 py-2">
              {run.outcome.status === 'running' ? (
                <p className="text-[13px] text-muted-foreground">执行中</p>
              ) : run.outcome.status === 'failed' ? (
                <p className="text-[13px] leading-5 text-rose-700 dark:text-rose-400">{run.outcome.error}</p>
              ) : (
                <CompletedRun outcome={run.outcome} time={time} current={run.id === last?.id} />
              )}
            </div>
          </details>
        ))}
      </div>
    </details>
  )
}

function CompletedRun({ outcome, time, current }: { current: boolean; outcome: Completed; time: (utc: string) => string }) {
  const sections = splitSections(outcome.judgment)
  const overdue = current && outcome.nextReview ? Date.parse(outcome.nextReview.dueAt) < Date.now() : false
  return (
    <>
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
      {outcome.nextReview && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
          <Clock size={12} className="text-subtle-foreground" />
          <span className="font-mono tabular-nums">{time(outcome.nextReview.dueAt)}</span>
          {overdue && <StatusPill tone="danger">已到期</StatusPill>}
        </div>
      )}
    </>
  )
}
