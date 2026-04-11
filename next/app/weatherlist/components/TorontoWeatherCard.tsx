'use client'

import type { ReactNode } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import { WeatherCardShell } from './WeatherCardShell'

type TorontoWeatherCardProps = {
  expanded: boolean
  onToggle: () => void
  href: string
  localTime: string
  loading: boolean
  llmLoading: boolean
  llmReady: boolean
  onRefresh: () => void
  onRunLlm: () => void
  children?: ReactNode
}

export function TorontoWeatherCard(props: TorontoWeatherCardProps) {
  return (
    <WeatherCardShell
      expanded={props.expanded}
      onToggle={props.onToggle}
      href={props.href}
      title="多伦多 Toronto"
      subtitle="CYYZ 锚点 + 内陆站链 + 湖风切入监测"
      localTime={props.localTime}
      headerClassName="bg-gradient-to-r from-emerald-500/5 to-cyan-500/5"
      accentClassName="hover:text-emerald-600"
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
            {props.llmLoading ? '分析中...' : props.llmReady ? '重新分析' : 'LLM 分析'}
          </button>
          <button
            onClick={(event) => {
              event.stopPropagation()
              props.onRefresh()
            }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600 transition-colors"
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
