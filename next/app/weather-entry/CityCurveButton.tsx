'use client'

import { useEffect, useState } from 'react'
import { WeatherNwpDialog } from '../weather/WeatherNwpDialog'
import type { WeatherCity } from '../weather/cities'
import type { MetarRow } from '../weather/metar-temperature'
import type { WatchedCityDay } from '@/weather-entry/status-types'

type Snapshot = { rows: MetarRow[]; checked: number | null; needsRefresh?: boolean; refreshFailed?: boolean }

export function CityCurveButton({ city, day, mobile = false, market }: { city: WeatherCity; day: string; mobile?: boolean; market?: WatchedCityDay | null }) {
  const [historical, setHistorical] = useState(false)
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<{ key: string; data: Snapshot } | null>(null)
  const [status, setStatus] = useState<'loading' | 'failed'>()
  const key = `${city.id}:${day}`
  const data = snapshot?.key === key ? snapshot.data : undefined

  useEffect(() => {
    if (!open || historical) return
    const controller = new AbortController()
    const url = `/api/weather-dashboard/metar?cityId=${city.id}&date=${day}`
    let busy = false
    async function read(endpoint: string) {
      const response = await fetch(endpoint, { signal: controller.signal, cache: 'no-store' })
      if (!response.ok) throw new Error('METAR unavailable')
      const result: Snapshot = await response.json()
      if (!controller.signal.aborted) setSnapshot({ key, data: result })
      return result
    }
    async function update() {
      if (busy || document.hidden) return
      busy = true
      try {
        let result = await read(url)
        if (result.needsRefresh && !controller.signal.aborted) {
          setStatus('loading')
          result = await read(url + '&refresh=1')
        }
        if (!controller.signal.aborted) setStatus(result.refreshFailed ? 'failed' : undefined)
      } catch {
        if (!controller.signal.aborted) setStatus('failed')
      } finally {
        busy = false
      }
    }
    void update()
    const timer = window.setInterval(update, 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [open, historical, city.id, day, key])

  const checked = data?.checked ? new Date(data.checked).toLocaleTimeString('zh-CN', {
    timeZone: city.timezone, hour: '2-digit', minute: '2-digit',
  }) : null
  const latest = data?.rows[0]?.observedAtLocal.slice(11)
  const marketLabels = market?.bucketProgress?.length ? market.bucketProgress.map((bucket) => bucket.label) : market?.leadingBucket ? [market.leadingBucket] : []
  return <>
    <button type="button" onClick={() => { setHistorical(false); setStatus('loading'); setOpen(true) }} aria-label={city.nameCn + ' ' + day + ' 曲线'}
      className={(mobile ? 'inline-flex min-h-11 min-w-11 justify-center' : 'ml-2 inline-flex min-h-7 font-normal') + ' items-center text-xs text-muted-foreground underline decoration-border underline-offset-4 hover:text-teal-700 focus-visible:outline focus-visible:outline-2 dark:hover:text-teal-400'}>曲线</button>
    {open && <WeatherNwpDialog onHistoricalChange={setHistorical} card={{ city, date: day, metarRows: data?.rows ?? [] }} metarStatus={status} marketLabels={marketLabels}
      metarNote={data ? `${latest ? '最新报文 ' + latest : '当天暂无归档报文'}${checked ? ' · 上次成功检查 ' + checked : ''}（当地时间）` : undefined}
      onClose={() => setOpen(false)} />}
  </>
}
