'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { BarChart3, LineChart } from 'lucide-react'

import { ThemeToggle } from '@/components/theme/ThemeToggle'

const navItems = [
  { href: '/m/crypto-strategies', label: 'Crypto策略', icon: LineChart },
  { href: '/m/crypto-strategies/stats', label: 'Crypto统计', icon: BarChart3 },
]

export function MobileNav() {
  const pathname = usePathname()
  const activeHref = navItems
    .map((item) => item.href)
    .sort((left, right) => right.length - left.length)
    .find((href) => pathname === href || pathname.startsWith(`${href}/`)) ?? null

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
              className={`flex h-full flex-1 flex-col items-center justify-center transition-colors ${
                isActive ? 'text-teal-700 dark:text-teal-400' : 'text-subtle-foreground active:text-muted-foreground'
              }`}
            >
              <Icon className={`h-5 w-5 ${isActive ? 'stroke-[2.5px]' : 'stroke-2'}`} />
              <span className="mt-0.5 text-[11px] font-medium">{item.label}</span>
            </Link>
          )
        })}
        <div className="flex h-full flex-1 items-center justify-center">
          <ThemeToggle />
        </div>
      </div>
    </nav>
  )
}
