'use client'

import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { WeatherCardShell } from './WeatherCardShell'

type MadridWeatherCardProps = {
  expanded: boolean
  onToggle: () => void
  href: string
  localTime: string
  loading: boolean
  onRefresh: () => void
  children?: ReactNode
}

export function MadridWeatherCard(props: MadridWeatherCardProps) {
  return (
    <WeatherCardShell
      expanded={props.expanded}
      onToggle={props.onToggle}
      href={props.href}
      title="马德里 Madrid"
      subtitle="LEMD 锚点 + 上风向链路 + 多模型峰值窗口"
      localTime={props.localTime}
      headerClassName="bg-gradient-to-r from-amber-500/5 to-orange-500/5"
      accentClassName="hover:text-amber-600"
      actions={
        <button
          onClick={(event) => {
            event.stopPropagation()
            props.onRefresh()
          }}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500 text-white text-sm font-medium hover:bg-amber-600 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${props.loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      }
    >
      {props.children}
    </WeatherCardShell>
  )
}
