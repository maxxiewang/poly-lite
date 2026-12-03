'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { MobileNav } from '@/components/mobile/MobileNav'

export default function MobileLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname()
  const terminal = path === '/m/weather' ? 'market'
    : path === '/m' || path === '/m/weather-entry' ? 'sweep' : undefined

  return (
    <div data-weather-terminal={terminal} className="mobile-shell min-h-screen bg-background flex flex-col pb-16 text-foreground">
      <header className="mobile-brandbar sticky top-0 z-40 flex items-center bg-surface px-3">
        <Link href="/m" className="inline-flex items-center gap-1.5" aria-label="Polylite 首页">
          <span className="terminal-mark" aria-hidden="true" />
          <span className="mobile-wordmark">Polylite</span>
        </Link>
      </header>
      <main className="flex-1 flex flex-col">{children}</main>
      <MobileNav />
    </div>
  )
}
