'use client'

import { useEffect, useState } from 'react'
import { formatNwpPeak, type NwpModelPeaks } from './nwp-opinion-types'
import type { TemperatureUnit } from './temperature-display'

export function NwpModelPeakStatus({ cityName, date, summary, loadFailed, unit = 'C' }: {
  cityName: string; date: string; summary: NwpModelPeaks | null; loadFailed: boolean; unit?: TemperatureUnit
}) {
  const sources = summary?.date === date ? summary.sources : undefined
  return <div role="group" aria-label={`${cityName} ECMWF与DWD当日预报峰值`} title="峰值为当次抓取覆盖的当地自然日有效时段，时间均为城市当地时间。抓取时间不是模型发布时间。" className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border-muted bg-surface-muted px-3 py-1.5 text-left text-[12px]">
    {([
      { key: 'ecmwf_ifs', label: 'ECMWF', color: 'text-teal-700 dark:text-teal-400' },
      { key: 'dwd_icon', label: 'DWD', color: 'text-violet-700 dark:text-violet-400' },
    ] as const).map(({ key, label, color }) => {
      const source = sources?.[key]
      const text = source ? source.status === 'failed' ? '获取失败' : source.peak ? formatNwpPeak(source.peak, unit) : '暂无当日预报'
        : loadFailed ? '摘要读取失败' : '正在读取…'
      return <span key={key} className={`font-mono tabular-nums ${color}`}>{label} {text}{source?.capturedAtLocal ? `（${source.capturedAtLocal.slice(11, 16)} 抓取）` : ''}</span>
    })}
    {loadFailed && sources ? <span className="text-amber-700 dark:text-amber-400">摘要更新失败</span> : null}
  </div>
}


export function DialogModelPeaks({ cityId, cityName, date, unit }: {
  cityId: number; cityName: string; date: string; unit: TemperatureUnit
}) {
  const [summary, setSummary] = useState<NwpModelPeaks | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let busy = false
    async function load() {
      if (busy || document.hidden) return
      busy = true
      try {
        const response = await fetch(`/api/weather-dashboard/nwp/model-peaks?cityId=${cityId}`, { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('模型摘要读取失败')
        const payload = await response.json() as NwpModelPeaks & { success?: boolean }
        if (!payload.success || payload.cityId !== cityId || !payload.sources?.ecmwf_ifs || !payload.sources?.dwd_icon) throw new Error('模型摘要格式无效')
        if (!controller.signal.aborted) {
          setSummary(payload)
          setFailed(false)
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      } finally {
        busy = false
      }
    }
    void load()
    const timer = window.setInterval(load, 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [cityId, date])

  return <NwpModelPeakStatus cityName={cityName} date={date} summary={summary} loadFailed={failed} unit={unit} />
}
