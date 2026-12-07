'use client'

import { MobileBrand } from '@/components/mobile/MobileBrand'
import { usePathname } from 'next/navigation'
import { MobileNav } from '@/components/mobile/MobileNav'

export default function MobileLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname()
  const terminal = path === '/m/weather' ? 'market'
    : path === '/m/logs' ? 'logs'
    : path === '/m/weather-stop-loss' ? 'stop'
    : path === '/m' || path === '/m/weather-entry' ? 'sweep' : undefined

  return (
    <div data-weather-terminal={terminal} className="mobile-shell min-h-screen bg-background flex flex-col pb-16 text-foreground">
      {terminal !== 'market' && <header className="mobile-brandbar sticky top-0 z-40 flex items-center bg-background px-3">
        <MobileBrand />
      </header>}
      <main className="flex-1 flex flex-col">{children}</main>
      <MobileNav />
    </div>
  )
}
