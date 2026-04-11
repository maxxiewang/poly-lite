'use client'

import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { WeatherCardShell } from './WeatherCardShell'

type ChengduWeatherCardProps = {
  expanded: boolean
  onToggle: () => void
  href: string
  loading: boolean
  children?: ReactNode
  collectionAction: ReactNode
  onRefresh: () => void
}

export function ChengduWeatherCard(props: ChengduWeatherCardProps) {
  return (
    <WeatherCardShell
      expanded={props.expanded}
      onToggle={props.onToggle}
      href={props.href}
      title="成都"
      subtitle="ZUUU 结算锚点 + 成都区域传播链研究"
      headerClassName="bg-gradient-to-r from-orange-500/5 to-amber-500/5"
      accentClassName="hover:text-orange-600"
      actions={
        <>
          {props.collectionAction}
          <button
            onClick={(event) => {
              event.stopPropagation()
              props.onRefresh()
            }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-orange-500 text-white text-sm font-medium hover:bg-orange-600 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${props.loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </>
      }
    >
      {props.children}
    </WeatherCardShell>
  )
}
