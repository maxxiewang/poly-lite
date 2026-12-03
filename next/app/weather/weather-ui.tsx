'use client'

import type { ReactNode } from 'react'

import { X } from 'lucide-react'

/** 表头：小的等宽大写标签，横向对齐各列。 */
export function TableHeader({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      role="row"
      className={`grid items-center gap-2 border-b border-border-muted bg-surface-muted px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-subtle-foreground ${className}`}
    >
      {children}
    </div>
  )
}

/** 表体行：与 TableHeader 共用同一套 grid 列定义。 */
export function TableRow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div role="row" className={`grid items-center gap-2 border-b border-border-muted px-3 py-1.5 last:border-0 ${className}`}>
      {children}
    </div>
  )
}

/** 键值明细行，用于 Drawer / Detail Panel 内的纵向指标列表。 */
export function DetailRow({ label, value, valueClassName = 'text-foreground' }: { label: string; value: ReactNode; valueClassName?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className={`font-mono text-sm font-medium tabular-nums ${valueClassName}`}>{value}</dd>
    </div>
  )
}

/** 状态胶囊：PRODUCTION READY 风格的小标签，颜色只表达语义。 */
export function StatusPill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'danger' }) {
  const tones = {
    neutral: 'border-border text-muted-foreground',
    ok: 'border-teal-600/40 text-teal-700 dark:border-teal-400/40 dark:text-teal-400',
    warn: 'border-amber-400/60 text-amber-700 dark:text-amber-400',
    danger: 'border-rose-400/60 text-rose-700 dark:text-rose-400',
  } as const
  return (
    <span className={`market-tag inline-flex items-center gap-1 whitespace-nowrap rounded-sm border px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] ${tones[tone]}`}>
      {children}
    </span>
  )
}

/** 区块标题栏：标题 + 右侧元信息，替代标题下方的说明标签。 */
export function SectionTitle({ title, meta, className = '' }: { title: ReactNode; meta?: ReactNode; className?: string }) {
  return (
    <div className={`mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 ${className}`}>
      <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">{title}</h2>
      {meta ? <span className="font-mono text-[13px] tabular-nums text-subtle-foreground">{meta}</span> : null}
    </div>
  )
}

/** 统一抽屉：桌面靠右，移动端满宽，避免卡片式弹层。 */
export function ReportDrawer({
  ariaLabel,
  title,
  subtitle,
  meta,
  onClose,
  children,
}: {
  ariaLabel: string
  title: ReactNode
  subtitle?: ReactNode
  meta?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  return (
    <div className="fixed inset-0 z-[100] flex justify-end bg-slate-950/40" onMouseDown={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        className="flex h-full w-full max-w-none flex-col overflow-hidden border-l border-border bg-surface shadow-2xl sm:max-w-[860px]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-3 py-2.5 sm:px-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">{title}</h2>
              {subtitle ? <span className="text-sm text-muted-foreground">{subtitle}</span> : null}
            </div>
            {meta ? <p className="mt-1 font-mono text-[13px] leading-5 text-subtle-foreground">{meta}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-sm border border-border px-1.5 py-1 text-muted-foreground hover:bg-surface-muted hover:text-foreground"
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </section>
    </div>
  )
}

/** 空状态 / 加载状态：保持等宽、低装饰。 */
export function ConsoleMessage({ text, tone = 'muted' }: { text: ReactNode; tone?: 'muted' | 'warn' | 'danger' }) {
  const tones = {
    muted: 'text-muted-foreground',
    warn: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
    danger: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300',
  } as const
  if (tone === 'muted') return <p className="px-3 py-8 text-center font-mono text-sm text-muted-foreground sm:px-4">{text}</p>
  return <p className={`m-3 flex items-start gap-2 rounded-sm border px-2.5 py-2 text-sm leading-5 sm:m-4 ${tones[tone]}`}>{text}</p>
}
