'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Home, Radio, Eye, CloudSun, Wind } from 'lucide-react'

const navItems = [
  { href: '/m', label: '比赛', icon: Home },
  { href: '/m/weatherlist', label: '天气市场', icon: Radio },
  { href: '/m/monitor', label: '监控', icon: Eye },
  { href: '/m/weather-analysis', label: '天气分析', icon: CloudSun },
  { href: '/m/weather-scraper', label: '抓取', icon: Wind },
]

export function MobileNav() {
  const pathname = usePathname()
  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-50 safe-area-pb">
      <div className="flex items-center justify-around h-14">
        {navItems.map((item) => {
          const Icon = item.icon
          const isActive = pathname === item.href || (item.href !== '/m' && pathname.startsWith(item.href))
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center flex-1 h-full transition-colors duration-200 ${
                isActive ? 'text-primary-600' : 'text-gray-400 hover:text-gray-600'
              }`}
            >
              <Icon className={`w-6 h-6 ${isActive ? 'stroke-[2.5px]' : 'stroke-2'}`} />
              <span className="text-[11px] mt-0.5 font-medium">{item.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
