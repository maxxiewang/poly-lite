'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

export function ThemeToggle({ mobile = false }: { mobile?: boolean }) {
  const [dark, setDark] = useState(false)

  useEffect(() => {
    setDark(document.documentElement.classList.contains('dark'))
  }, [])

  const toggle = () => {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    try {
      localStorage.setItem('theme', next ? 'dark' : 'light')
    } catch {
      // localStorage 不可用（如隐私模式）时静默失败
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? '切换到浅色模式' : '切换到深色模式'}
      title={dark ? '切换到日间模式' : '切换到夜间模式'}
      className={mobile
        ? 'flex h-full flex-1 flex-col items-center justify-center text-subtle-foreground transition-colors active:text-muted-foreground'
        : 'theme-toggle inline-flex h-8 w-8 items-center justify-center border border-border bg-surface text-muted-foreground transition-colors hover:text-foreground active:bg-slate-100 dark:active:bg-slate-800'}
    >
      {dark ? <Sun className={mobile ? 'h-5 w-5 stroke-[2.25px]' : undefined} size={16} /> : <Moon className={mobile ? 'h-5 w-5 stroke-[2.25px]' : undefined} size={16} />}
      {mobile ? <span className="mt-0.5 text-[11px] font-medium">{dark ? '日间' : '夜间'}</span> : null}
    </button>
  )
}
