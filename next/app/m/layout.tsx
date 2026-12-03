'use client'

import { usePathname } from 'next/navigation'
import { MobileNav } from '@/components/mobile/MobileNav'

export default function MobileLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname()
  const terminal = path === '/m/weather' ? 'market'
    : path === '/m' || path === '/m/weather-entry' ? 'sweep' : undefined

  return (
    <div data-weather-terminal={terminal} className="mobile-shell min-h-screen bg-background flex flex-col pb-16 text-foreground">
      <main className="flex-1 flex flex-col">{children}</main>
      <MobileNav />
    </div>
  )
}
