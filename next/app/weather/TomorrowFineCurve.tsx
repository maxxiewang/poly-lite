'use client'

import { useEffect, useState } from 'react'
import type { WeatherCity } from './cities'
import { fineCheckpoints, fineReview, type FineArchive, type FinePoint } from './tomorrow-fine-review'

type Payload = FineArchive & { now: string; captureError: string | null; error?: string }
const temp = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}°C`
const clock = (time: string | number, zone: string, seconds = false) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' as const } : {}), hourCycle: 'h23' }).format(new Date(time))
const dateInZone = (time: string, zone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time))

export function TomorrowFineCurve({ city, date, refreshKey }: { city: WeatherCity; date: string; refreshKey: number }) {
  const [selectedDate, setSelectedDate] = useState(date)
  const [mode, setMode] = useState<'live' | 'history'>('live')
  const [decision, setDecision] = useState('')
  const [windowMode, setWindowMode] = useState<'two' | 'peak' | 'all'>('two')
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [version, setVersion] = useState(0)
  const [selectedPoint, setSelectedPoint] = useState<FinePoint | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(null); setData(null); setSelectedPoint(null)
    const params = new URLSearchParams({ cityId: String(city.id), date: selectedDate })
    fetch(`/api/weather-dashboard/nwp/fine?${params}`, { method: mode === 'live' ? 'POST' : 'GET', signal: controller.signal, cache: 'no-store' })
      .then(async (r) => {
        const payload = await r.json() as Payload
        if (!r.ok) throw new Error(payload.error || '5 分钟预报读取失败')
        if (!controller.signal.aborted) setData(payload)
      })
      .catch((e: unknown) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '读取失败') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [city.id, selectedDate, mode, refreshKey, version])
  useEffect(() => {
    if (mode !== 'live') return
    const timer = setInterval(() => setVersion((v) => v + 1), 300_000)
    return () => clearInterval(timer)
  }, [mode])

  const now = data ? Date.parse(data.now) : 0
  const checkpoints = data ? fineCheckpoints(selectedDate, city.timezone, now) : []
  const latestSnapshot = data?.snapshots[data.snapshots.length - 1]
  const defaultCheckpoint = checkpoints.filter((c) => latestSnapshot && c.utc >= latestSnapshot.capturedAtUtc)[0]?.utc ?? checkpoints[checkpoints.length - 1]?.utc ?? ''
  const at = mode === 'live' ? data?.now ?? '' : checkpoints.some((c) => c.utc === decision) ? decision : defaultCheckpoint
  const review = data && at ? fineReview(data, at, now) : null
  const boundary = Date.parse(at)
  const future = review?.snapshot?.points.filter((p) => Date.parse(p.time) >= boundary && dateInZone(p.time, city.timezone) === selectedDate) ?? []
  const peak = future.length ? Math.max(...future.map((p) => p.temperature)) : null
  const peakPoints = future.filter((p) => p.temperature === peak)
  const peakAt = peakPoints.length ? Date.parse(peakPoints[0].time) : boundary
  const halfPeakTimes = future.filter((p) => Date.parse(p.time) <= boundary + 1800_000 && p.temperature === review?.predicted).map((p) => clock(p.time, city.timezone))
  const from = windowMode === 'two' ? boundary - 30 * 60_000 : windowMode === 'peak' ? peakAt - 3600_000 : boundary - 30 * 60_000
  const to = windowMode === 'two' ? boundary + 2 * 3600_000 : windowMode === 'peak' ? peakAt + 3600_000 : Math.max(boundary + 3600_000, ...future.map((p) => Date.parse(p.time)))
  const points = future.filter((p) => Date.parse(p.time) >= from && Date.parse(p.time) <= to)
  const observations = data?.observations.filter((p) => Date.parse(p.time) >= from && Date.parse(p.time) <= to && Date.parse(p.firstSeenAt) <= now) ?? []
  const values = [...points.map((p) => p.temperature), ...observations.map((p) => p.temperature), ...(review?.baseline != null ? [review.baseline] : [])]
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].find((v) => v >= (values.length ? (Math.max(...values) - Math.min(...values) + 0.4) / 4 : 0.25)) ?? 20
  const low = values.length ? Math.floor((Math.min(...values) - 0.2) / step) * step : 0
  const high = values.length ? Math.max(low + step, Math.ceil((Math.max(...values) + 0.2) / step) * step) : 1
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step)
  const timeStep = to - from <= 3 * 3600_000 ? 1800_000 : 3600_000
  const timeTicks = Array.from({ length: Math.max(0, Math.floor(to / timeStep) - Math.ceil(from / timeStep) + 1) }, (_, i) => Math.ceil(from / timeStep) * timeStep + i * timeStep)
  const x = (t: number) => 65 + (t - from) / (to - from) * 850
  const y = (v: number) => 235 - (v - low) / (high - low) * 190
  const style = 'rounded-sm border border-border px-2 py-1.5 text-[12px] hover:bg-surface-muted disabled:opacity-50'
  const insight = !review?.snapshot ? '没有判断时刻之前 10 分钟内的预报快照，不能还原此次判断。'
    : !review.complete ? '未来 30 分钟的 5 分钟点不完整，暂不判断是否超过参考最高。'
    : review.baseline === null ? '当时已收到的观测缺失或超过 60 分钟未更新，无法建立最高温参考。'
    : review.predictedNewHigh ? `未来 30 分钟预报有高于当时已收到最高观测的点，最大高出 ${(review.predicted! - review.baseline).toFixed(1)}°C。`
    : '未来 30 分钟预报未超过当时已收到的最高观测温度。'

  return <section aria-label="5 分钟预报回看" className="m-3 border border-border bg-surface sm:m-5">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-muted px-4 py-3">
      <div><h3 className="text-sm font-semibold text-foreground">峰值时段 · 5 分钟走势</h3><p className="mt-1 text-[11px] text-subtle-foreground">Tomorrow.io · {city.timezone} · 预报与后续机场报文对照</p></div>
      <div className="flex gap-1">
        <button type="button" aria-pressed={mode === 'live'} className={`${style} ${mode === 'live' ? 'bg-surface-muted font-semibold' : ''}`} onClick={() => { setSelectedDate(date); setMode('live'); setSelectedPoint(null) }}>实时</button>
        <button type="button" aria-pressed={mode === 'history'} className={`${style} ${mode === 'history' ? 'bg-surface-muted font-semibold' : ''}`} onClick={() => { setMode('history'); setDecision(''); setSelectedPoint(null) }}>历史回看</button>
        <button type="button" disabled={loading} className={style} onClick={() => setVersion((v) => v + 1)}>{loading ? '读取中…' : '更新'}</button>
      </div>
    </header>
    <div className="flex flex-wrap items-center gap-3 px-4 pt-3 text-[12px] text-muted-foreground">
      {mode === 'history' ? <>
        <label>当地日期 <input aria-label="回看当地日期" type="date" max={date} value={selectedDate} onChange={(e) => { setSelectedDate(e.target.value); setDecision(''); setSelectedPoint(null) }} className="ml-1 rounded-sm border border-border bg-surface p-1 text-foreground" /></label>
        <label>判断时刻 <select aria-label="回看判断时刻" value={at} onChange={(e) => { setDecision(e.target.value); setSelectedPoint(null) }} className="ml-1 rounded-sm border border-border bg-surface p-1 text-foreground">{checkpoints.map((c) => <option key={c.utc} value={c.utc}>{c.label}</option>)}</select></label>
      </> : <span>未来半小时 · 每 5 分钟自动更新一次（打开期间）</span>}
      <div className="ml-auto flex flex-wrap gap-1">{([['two', '未来 2 小时'], ['peak', '峰值附近'], ['all', '全部可用时段']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={windowMode === key} className={`${style} ${windowMode === key ? 'bg-surface-muted font-semibold text-foreground' : ''}`} onClick={() => { setWindowMode(key); setSelectedPoint(null) }}>{label}</button>)}</div>
    </div>
    {loading ? <p role="status" className="px-4 py-8 text-sm text-subtle-foreground">正在读取 5 分钟预报与归档…</p> : null}
    {error ? <p role="alert" className="px-4 py-4 text-sm text-rose-600">{error}</p> : null}
    {data && review ? <>
      <div className="grid grid-cols-1 gap-3 px-4 py-4 font-mono tabular-nums sm:grid-cols-3">
        {[['当时已收到的当日最高', temp(review.baseline)], ['未来 30 分钟预报最高', temp(review.predicted)], ['后续报文区间最高', temp(review.observed)]].map(([label, value]) => <div key={label}><p className="text-[11px] text-subtle-foreground">{label}</p><p className="mt-1 text-xl font-semibold text-foreground">{value}</p></div>)}
      </div>
      <p className="px-4 text-[12px] font-medium text-foreground" aria-live="polite">{insight}</p>
      {halfPeakTimes.length ? <p className="px-4 pt-1 font-mono text-[11px] text-teal-700 dark:text-teal-400">未来半小时预报最高对应点：{halfPeakTimes.join('、')}</p> : null}
      <p className="px-4 pt-1 text-[11px] text-subtle-foreground">{review.snapshot ? `快照：${dateInZone(review.snapshot.capturedAtUtc, city.timezone)} ${clock(review.snapshot.capturedAtUtc, city.timezone, true)} 抓取 · 距判断时刻 ${((boundary - Date.parse(review.snapshot.capturedAtUtc)) / 60_000).toFixed(1)} 分钟` : '缺少归档，不能用后来的预报补齐。'}</p>
      {values.length ? <div className="overflow-x-auto px-2 pt-2">
        <svg viewBox="0 0 950 280" className="block w-full min-w-[680px]" role="img" aria-label="5 分钟预报曲线、未来半小时范围和后续 METAR 观测点">
          <defs><clipPath id={`fine-clip-${city.id}`}><rect x="65" y="32" width="850" height="203" /></clipPath></defs>
          <g clipPath={`url(#fine-clip-${city.id})`}>
            <rect x={x(boundary)} y="32" width={x(boundary + 30 * 60_000) - x(boundary)} height="203" fill="#0f766e" opacity="0.07" />
            {ticks.map((v, i) => <line key={i} x1="65" x2="915" y1={y(v)} y2={y(v)} stroke="#94a3b8" strokeOpacity="0.25" strokeDasharray="3 5" />)}
            <line x1={x(boundary)} x2={x(boundary)} y1="32" y2="235" stroke="#64748b" strokeDasharray="4 4" />
            <line x1={x(boundary + 30 * 60_000)} x2={x(boundary + 30 * 60_000)} y1="32" y2="235" stroke="#0f766e" strokeDasharray="4 4" />
            {review.baseline !== null ? <line x1="65" x2="915" y1={y(review.baseline)} y2={y(review.baseline)} stroke="#f97316" strokeDasharray="6 4" /> : null}
            {points.slice(1).map((p, i) => Date.parse(p.time) - Date.parse(points[i].time) <= 300_000 ? <line key={p.time} x1={x(Date.parse(points[i].time))} y1={y(points[i].temperature)} x2={x(Date.parse(p.time))} y2={y(p.temperature)} stroke="#0f766e" strokeWidth="2.5" /> : null)}
            {points.map((p) => <g key={p.time}>
              <circle cx={x(Date.parse(p.time))} cy={y(p.temperature)} r={selectedPoint?.time === p.time ? 5 : 2.5} fill="#0f766e" />
              <circle role="button" tabIndex={0} aria-label={`${clock(p.time, city.timezone)} 预报 ${temp(p.temperature)}`} cx={x(Date.parse(p.time))} cy={y(p.temperature)} r="9" fill="transparent" className="cursor-pointer" onMouseEnter={() => setSelectedPoint(p)} onFocus={() => setSelectedPoint(p)} onClick={() => setSelectedPoint(p)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedPoint(p) } }}><title>{`${clock(p.time, city.timezone)} 预报 ${temp(p.temperature)}`}</title></circle>
            </g>)}
            {observations.map((p) => <circle key={p.time} cx={x(Date.parse(p.time))} cy={y(p.temperature)} r="4" fill="#f97316"><title>{`${clock(p.time, city.timezone)} METAR ${temp(p.temperature)} · 首次收到 ${clock(p.firstSeenAt, city.timezone, true)}`}</title></circle>)}
          </g>
          {ticks.map((v, i) => <text key={i} x="57" y={y(v) + 4} textAnchor="end" fill="#94a3b8" fontSize="11">{v.toFixed(1)}°C</text>)}
          {timeTicks.map((t) => <text key={t} x={x(t)} y="259" textAnchor="middle" fill="#94a3b8" fontSize="11">{clock(t, city.timezone)}</text>)}
          {boundary >= from && boundary <= to ? <text x={x(boundary)} y="24" textAnchor="middle" fill="#64748b" fontSize="11">{mode === 'live' ? '现在' : '判断时刻'}</text> : null}
          {boundary + 1800_000 >= from && boundary + 1800_000 <= to ? <text x={x(boundary + 1800_000)} y="24" textAnchor="middle" fill="#0f766e" fontSize="11">+30 分钟</text> : null}
        </svg>
      </div> : <p className="px-4 py-8 text-sm text-subtle-foreground">该日期暂无归档。归档启用前的数据无法还原。</p>}
      <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 pb-3 text-[11px] text-subtle-foreground"><span className="text-teal-700 dark:text-teal-400">● 5 分钟预报</span><span className="text-orange-600">● METAR 观测点 · 虚线为当时参考最高</span><span>浅色区域：判断时刻之后 30 分钟</span></div>
      {selectedPoint ? <p aria-live="polite" className="border-t border-border-muted px-4 py-2 font-mono text-[12px] text-foreground">{clock(selectedPoint.time, city.timezone)} 预报 {temp(selectedPoint.temperature)}{review.baseline !== null ? ` · 比当时最高${selectedPoint.temperature >= review.baseline ? '高' : '低'} ${Math.abs(selectedPoint.temperature - review.baseline).toFixed(1)}°C` : ''}</p> : null}
      <div className="space-y-1 border-t border-border-muted px-4 py-3 text-[12px] text-muted-foreground">
        <p>半小时后（{clock(boundary + 1800_000, city.timezone)}）：预报 {temp(review.predictedTarget?.temperature ?? null)} · 对应时刻报文 {temp(review.target?.temperature ?? null)}{review.target && review.predictedTarget ? ` · 误差 ${(review.predictedTarget.temperature - review.target.temperature).toFixed(1)}°C` : ' · 缺少精确对应点，不插值补齐'}</p>
        <p>{review.observedNewHigh === true ? '后续已收到的区间报文出现更高温度。' : review.observedNewHigh === false ? '后续已收到的区间报文未见更高温度；不代表报文间没有更高温度。' : '缺少当时参考或后续报文，暂不能检验。'}{!review.settled ? ' 未来半小时尚未结束。' : ''}{review.verifiedThrough ? ` 已收到至 ${clock(review.verifiedThrough, city.timezone)} 的区间报文。` : ''}</p>
        <p className="text-[11px] text-subtle-foreground">预报粒度不代表更新频率或准确率。仅对照可得 METAR 报文，不代表市场结算最高温。参考最高仅限归档已收到的报文；首次归档前的接收历史、缺失报文和报文间峰值未知。</p>
        <p className="text-[11px] text-subtle-foreground">本日 {data.snapshots.length} 次有效预报 / {data.polls.length} 次抓取记录 · {data.polls.filter((p) => p.forecastError).length} 次预报失败 · {data.polls.filter((p) => p.observationError).length} 次观测失败{data.polls[0] ? ` · 首次归档 ${clock(data.polls[0].capturedAtUtc, city.timezone, true)}` : ''}。未运行归档脚本时，仅在打开实时图期间抓取。</p>
        {data.captureError ? <p className="text-amber-700 dark:text-amber-400">{data.captureError}</p> : null}
      </div>
    </> : null}
  </section>
}
