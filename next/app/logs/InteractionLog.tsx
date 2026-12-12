'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import type { CityDayLog } from './city-day'
import { runLabel } from '@/weather-analysts/run-label'

function download(report: CityDayLog) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'dsh-' + report.cityId + '-' + report.marketDate + '.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Detail({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="my-2 rounded border border-border px-3">
    <summary className="cursor-pointer py-2 font-medium">{label}</summary>
    {open && <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all border-t border-border py-3 text-xs">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>}
  </details>
}

export default function InteractionLog({report}: {report: CityDayLog}) {
  const { runs } = report
  const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: report.timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  return <div className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-semibold">{report.city} · {report.marketDate}</h2>
        <p className="mt-1 text-muted-foreground">{report.timezone} 当地时间 · {runs.length} 轮 DSH 分析</p></div>
      <button onClick={() => download(report)} className="flex items-center gap-2 rounded border border-border bg-surface px-3 py-2"><Download size={15}/>下载当日 JSON</button>
    </header>
    {report.gaps.map(gap => <p key={gap} role="status">{gap}</p>)}
    {!runs.length && <p>当天尚无可展示的 DSH 分析记录。</p>}
    <ol className="divide-y divide-border border-y border-border">{runs.map(run => {
      const out = run.outcome
      return <li key={run.id}>
        <details className="py-2">
          <summary className="cursor-pointer py-1">
            <time className="mr-3 font-mono text-xs text-muted-foreground" dateTime={run.wokeAt}>{clock.format(new Date(run.wokeAt))}</time>
            {run.reason} · <b>{runLabel(run) || (out.status === 'completed' ? out.phase : out.status)}</b>
          </summary>
          <p className="my-2 leading-relaxed">{out.status === 'completed' ? out.judgment : out.status === 'failed' ? out.error : '等待本轮分析完成'}</p>
          {out.status === 'completed' && out.entryDecision && <p className="my-2"><b>程序发布 {out.entryDecision.action}</b> · {out.entryDecision.reason}</p>}
          {out.status === 'completed' && out.nextReview && <p className="my-2">预约复看 {clock.format(new Date(out.nextReview.dueAt))} · {out.nextReview.purpose}</p>}
          {run.input != null && <Detail label="上送 DSH 的数据快照" value={run.input}/>}
          {run.turns?.map((turn, i) => <Detail key={i} label={clock.format(new Date(turn.at)) + ' · ' + ({system:'系统提示', user:'上送原文', assistant:'DSH 原始答复'}[turn.role])} value={turn.content}/>)}
          <Detail label="调度与程序记录" value={{id:run.id, trigger:run.trigger, previousPlanRunId:run.previousPlanRunId, marketAlerts:run.marketAlerts, outcome:out}}/>
          {run.gaps.map(gap => <p className="text-xs text-muted-foreground" key={gap}>{gap}</p>)}
        </details>
      </li>
    })}</ol>
  </div>
}
