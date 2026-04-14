'use client'

import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

type WeatherCardShellProps = {
  expanded: boolean
  onToggle: () => void
  href?: string
  title: ReactNode
  subtitle?: string
  localTime?: string
  headerClassName: string
  accentClassName?: string
  actions?: ReactNode
  children?: ReactNode
}

export function WeatherCardShell({
  expanded,
  onToggle,
  href,
  title,
  subtitle,
  localTime,
  headerClassName,
  accentClassName = '',
  actions,
  children,
}: WeatherCardShellProps) {
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-4">
      <div
        onClick={onToggle}
        className={`px-4 py-3 border-b border-gray-200 flex items-center justify-between gap-3 cursor-pointer ${headerClassName}`}
      >
        <div>
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
              className={`text-lg font-bold text-gray-900 transition-colors ${accentClassName}`}
            >
              {title}
            </a>
          ) : (
            <h1 className="text-lg font-bold text-gray-900">{title}</h1>
          )}
          {subtitle ? <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p> : null}
        </div>

        <div className="flex items-center gap-3">
          {localTime ? <div className="text-lg font-mono font-bold text-gray-700">{localTime}</div> : null}
          {actions}
          {expanded ? <ChevronDown className="w-5 h-5 text-gray-400" /> : <ChevronRight className="w-5 h-5 text-gray-400" />}
        </div>
      </div>

      {expanded ? <div className="p-4">{children}</div> : null}
    </div>
  )
}
