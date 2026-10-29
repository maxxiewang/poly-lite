'use client'

import { formatNwpPeak, type NwpModelPeaks } from './nwp-opinion-types'

export function NwpModelPeakStatus({ cityName, date, summary, loadFailed, onOpen }: {
  cityName: string; date: string; summary: NwpModelPeaks | null; loadFailed: boolean; onOpen: () => void
}) {
  const sources = summary?.date === date ? summary.sources : undefined
  return <button type="button" onClick={onOpen} aria-label={`${cityName} ECMWF与DWD预报曲线`} title="查看模型曲线；峰值为当次抓取覆盖的当日剩余06:00–21:00时段，时间均为城市当地时间。抓取时间不是模型发布时间。" className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border-muted bg-surface-muted px-3 py-1.5 text-left text-[12px] hover:bg-sky-50 dark:hover:bg-sky-400/10">
    {([
      { key: 'ecmwf_ifs', label: 'ECMWF', color: 'text-teal-700 dark:text-teal-400' },
      { key: 'dwd_icon', label: 'DWD', color: 'text-violet-700 dark:text-violet-400' },
    ] as const).map(({ key, label, color }) => {
      const source = sources?.[key]
      const text = source ? source.status === 'failed' ? '获取失败' : source.peak ? formatNwpPeak(source.peak) : '暂无剩余预报'
        : loadFailed ? '摘要读取失败' : '正在读取…'
      return <span key={key} className={`font-mono tabular-nums ${color}`}>{label} {text}{source?.capturedAtLocal ? `（${source.capturedAtLocal.slice(11, 16)} 抓取）` : ''}</span>
    })}
    {loadFailed && sources ? <span className="text-amber-700 dark:text-amber-400">摘要更新失败</span> : null}
  </button>
}
