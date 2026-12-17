'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { ThemeToggle } from '@/components/theme/ThemeToggle'

export function Navigation({ terminal }: { terminal?: 'market' | 'sweep' | 'stop' | 'logs' }) {
  const pathname = usePathname()
  const links = [
    { href: '/weather', label: 'Weather' },
    { href: '/weather-entry', label: 'Closeout' },
    { href: '/weather-stop-loss', label: 'Stoploss' },
    { href: '/sports-middle', label: 'Sports' },
    { href: '/sports-arbitrage', label: '对冲扫描' },
    { href: '/logs', label: '日志' },
  ]
  const activeHref = pathname === '/' ? '/weather' : pathname

  return (
    <nav data-weather-terminal={terminal} className="fixed inset-x-0 top-0 z-50 border-b border-border bg-surface">
      <div className="pc-nav-inner mx-auto flex h-12 max-w-[1600px] items-center px-5 lg:px-8">
        <Link href="/" className="pc-brand mr-7 flex shrink-0 items-center gap-2 text-foreground">
          {terminal ? (
            <span className="terminal-mark" aria-hidden="true" />
          ) : (
            <Image src="/icons/polyicon.svg" alt="" width={18} height={18} />
          )}
          <span className="pc-wordmark text-sm font-semibold tracking-[-0.03em]">Polylite</span>
        </Link>
        <div className="min-w-0 flex-1 overflow-x-auto">
          <div className="pc-nav-links flex h-12 items-stretch gap-1">
            {links.map((link) => {
              const isActive = activeHref === link.href
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex shrink-0 items-center border-b-2 px-2.5 text-[12px] font-medium transition-colors ${
                    isActive
                      ? 'border-teal-600 text-teal-800 dark:border-teal-400 dark:text-teal-400'
                      : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
                  }`}
                >
                  {link.label}
                </Link>
              )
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
