'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { ThemeToggle } from '@/components/theme/ThemeToggle'

export function Navigation() {
  const pathname = usePathname()
  const links = [
    { href: '/crypto-strategies', label: 'Crypto策略' },
    { href: '/crypto-strategies/stats', label: 'Crypto统计' },
    { href: '/sql', label: 'SQL' },
    { href: '/logs', label: '日志' },
  ]
  const activeHref = links.map((link) => link.href).sort((left, right) => right.length - left.length).find((href) => pathname === href || pathname.startsWith(`${href}/`)) ?? (pathname === '/' ? '/crypto-strategies' : null)

  return (
    <nav className="fixed inset-x-0 top-0 z-50 border-b border-border bg-surface">
      <div className="mx-auto flex h-12 max-w-[1600px] items-center px-5 lg:px-8">
        <Link href="/" className="mr-7 flex shrink-0 items-center gap-2 text-foreground">
          <Image src="/icons/polyicon.svg" alt="Polylite" width={18} height={18} />
          <span className="text-sm font-semibold tracking-[-0.03em]">Polylite</span>
          <span className="hidden border-l border-border pl-2 font-mono text-[10px] uppercase tracking-[0.14em] text-subtle-foreground xl:inline">Operations</span>
        </Link>
        <div className="min-w-0 flex-1 overflow-x-auto">
          <div className="flex h-12 items-stretch gap-1">
            {links.map((link) => {
              const isActive = activeHref === link.href
              return <Link key={link.href} href={link.href} className={`inline-flex shrink-0 items-center border-b-2 px-2.5 text-[12px] font-medium transition-colors ${isActive ? 'border-teal-600 text-teal-800 dark:border-teal-400 dark:text-teal-400' : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'}`}>{link.label}</Link>
            })}
          </div>
        </div>
        <div className="ml-4 flex shrink-0 items-center">
          <ThemeToggle />
        </div>
      </div>
    </nav>
  )
}
