'use client'

import type { ReactNode } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import { WeatherCardShell } from './WeatherCardShell'

type BeijingWeatherCardProps = {
  expanded: boolean
  onToggle: () => void
  href: string
  loading: boolean
  llmLoading: boolean
  llmReady: boolean
  onRefresh: () => void
  onRunLlm: () => void
  children?: ReactNode
}

export function BeijingWeatherCard(props: BeijingWeatherCardProps) {
  return (
    <WeatherCardShell
      expanded={props.expanded}
      onToggle={props.onToggle}
      href={props.href}
      title="北京"
      subtitle="ZBAA 锚点 + 山前/平原链路 + 多模型峰值窗口"
      headerClassName="bg-gradient-to-r from-red-500/5 to-orange-500/5"
      accentClassName="hover:text-red-600"
      actions={
        <>
          <button
            onClick={(event) => {
              event.stopPropagation()
              props.onRunLlm()
            }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-fuchsia-600 text-white text-sm font-medium hover:bg-fuchsia-700 transition-colors"
          >
            <Sparkles className={`w-4 h-4 ${props.llmLoading ? 'animate-pulse' : ''}`} />
            {props.llmLoading ? 'Analyzing...' : props.llmReady ? 'Re-run LLM' : 'LLM'}
          </button>
          <button
            onClick={(event) => {
              event.stopPropagation()
              props.onRefresh()
            }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-red-500 text-white text-sm font-medium hover:bg-red-600 transition-colors"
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
