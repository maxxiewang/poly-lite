'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CloudSun, Radar, Thermometer, Zap } from 'lucide-react'

const navItems = [
  { href: '/m/focus-weather', label: '重点天气', icon: Thermometer },
  { href: '/m/weather-analysis', label: '天气分析', icon: CloudSun },
  { href: '/m/weather-shadow', label: '影子信号', icon: Radar },
  { href: '/m/weather-shadow/flash-crash', label: '闪崩信号', icon: Zap },
]

export function MobileNav() {
  const pathname = usePathname()

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t border-slate-200 bg-white/95 backdrop-blur safe-area-pb">
      <div className="mx-auto flex h-14 max-w-md items-center justify-around">
        {navItems.map((item) => {
          const Icon = item.icon
          const isActive = pathname === item.href || (item.href !== '/m/weather-shadow' && pathname.startsWith(`${item.href}/`))

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex h-full flex-1 flex-col items-center justify-center transition-colors ${
                isActive ? 'text-teal-700' : 'text-slate-400 active:text-slate-700'
              }`}
            >
              <Icon className={`h-5 w-5 ${isActive ? 'stroke-[2.5px]' : 'stroke-2'}`} />
              <span className="mt-0.5 text-[11px] font-medium">{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
