'use client'
import { useEffect, useState } from 'react'
import type { CityDayRecord } from '@/weather-analysts/record'

type Data = { record: CityDayRecord | null; online: boolean; worker: { error: string | null } | null }
export function AnalystComparison({
  cityId,
  date,
  timezone,
}: {
  cityId: number
  date: string
  timezone: string
}) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    setData(null)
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
  }, [cityId, date, open])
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
  return (
    <div className="border-b border-border-muted px-3 py-1 text-sm">
      <button
        type="button"
        aria-expanded={open}
        className="py-1 font-semibold text-teal-700 dark:text-teal-400"
        onClick={() => setOpen(!open)}
      >
        分析对照 {open ? '▴' : '▾'}
      </button>
      {open && (
        <div className="grid gap-3 py-2 sm:grid-cols-2">
          <section>
            <strong>DSH</strong>
            <p role="status">
              {error
                ? '状态读取失败'
                : !data
                  ? '正在读取…'
                  : !data.online
                    ? '后台未连接'
                    : (data.worker?.error ?? '后台在线')}
            </p>
            {!last && data && <p>当天尚无分析记录</p>}
            {[...runs].reverse().map((r, i) => (
              <details key={r.id} open={i === 0 || undefined} className="my-2">
                <summary>
                  {time(r.wokeAt)} · {r.reason}
                </summary>
                {r.outcome.status === 'running' ? (
                  <p>执行中</p>
                ) : r.outcome.status === 'failed' ? (
                  <p>{r.outcome.error}</p>
                ) : (
                  <>
                    <strong>{r.outcome.phase}</strong>
                    <p>{r.outcome.judgment}</p>
                    {r.outcome.evidence.map((e, j) => (
                      <p key={j}>{e.fact}</p>
                    ))}
                    {r.outcome.gaps.map((g, j) => (
                      <p key={j}>缺口 · {g}</p>
                    ))}
                    <p>下一步 · {r.outcome.nextAction}</p>
                    {r.outcome.nextReview && (
                      <p>
                        预约 · {time(r.outcome.nextReview.dueAt)}{' '}
                        {i === 0 && Date.parse(r.outcome.nextReview.dueAt) < Date.now() ? '（已到期）' : ''}
                      </p>
                    )}
                  </>
                )}
              </details>
            ))}
          </section>
          <section>
            <strong>Mastra</strong>
            <p>尚未接入</p>
          </section>
        </div>
      )}
    </div>
  )
}
