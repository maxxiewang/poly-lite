'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowLeftRight, Activity, ScrollText, Radar, Shield, Thermometer } from 'lucide-react'

import { ThemeToggle } from '@/components/theme/ThemeToggle'

const navItems = [
  { href: '/m/weather', label: 'Weather', icon: Thermometer },
  { href: '/m/weather-entry', label: 'Closeout', icon: Radar },
  { href: '/m/weather-stop-loss', label: '持仓止损', icon: Shield },
  { href: '/m/sports-middle', label: 'Sports', icon: Activity },
  { href: '/m/sports-arbitrage', label: '对冲', icon: ArrowLeftRight },
  { href: '/m/logs', label: '日志', icon: ScrollText },
]

export function MobileNav() {
  const pathname = usePathname()
  const activeHref = pathname === '/m' ? '/m/weather' : navItems.find(
    ({ href }) => pathname === href || pathname.startsWith(`${href}/`)
  )?.href

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t border-border-muted bg-surface/95 backdrop-blur safe-area-pb">
      <div className="mx-auto flex h-14 max-w-md items-center justify-around">
        {navItems.map((item) => {
          const Icon = item.icon
          const isActive = item.href === activeHref

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              className={`flex h-full flex-1 flex-col items-center justify-center transition-colors ${
                isActive ? 'text-teal-700 dark:text-teal-400' : 'text-subtle-foreground active:text-muted-foreground'
              }`}
            >
              <Icon className={`h-5 w-5 ${isActive ? 'stroke-[2.5px]' : 'stroke-2'}`} />
              <span className="mt-0.5 text-[11px] font-medium">{item.label}</span>
            </Link>
          )
        })}
        <ThemeToggle mobile />
      </div>
    </nav>
  )
}
