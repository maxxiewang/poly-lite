'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Home, Users, Radar } from 'lucide-react'

const navItems = [
  { href: '/m', label: '比赛', icon: Home },
  { href: '/m/profiles', label: '画像', icon: Users },
  { href: '/m/signals', label: '雷达', icon: Radar },
]

export function MobileNav() {
  const pathname = usePathname()
  return (
    <nav className="fixed bottom-3 left-3 right-3 bg-white/80 backdrop-blur-lg border border-white/20 shadow-lg rounded-2xl z-50">
      <div className="flex justify-around items-center h-12">
        {navItems.map((item) => {
          const Icon = item.icon
          const isActive = pathname === item.href || (item.href !== '/m' && pathname.startsWith(item.href))
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center justify-center w-full h-full rounded-xl transition-all duration-300 cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-r from-teal-500/10 to-cyan-500/10 text-teal-600'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              <Icon className="w-5 h-5" />
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
