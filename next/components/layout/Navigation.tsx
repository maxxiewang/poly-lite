'use client'

import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { Home, Users, Radar, BookOpen, Clock, Timer, Database, FileText } from 'lucide-react'

export function Navigation() {
  const pathname = usePathname()

  const links = [
    { href: '/', label: '比赛列表', icon: Home },
    { href: '/profiles', label: '用户画像', icon: Users },
    { href: '/signals', label: '持仓雷达', icon: Radar },
    { href: '/alpha-scoring', label: '算法说明', icon: BookOpen },
    { href: '/tasks', label: '采集任务', icon: Clock },
    { href: '/scheduler', label: '定时调度', icon: Timer },
    { href: '/sql', label: 'SQL操作台', icon: Database },
    { href: '/logs', label: '日志查看', icon: FileText },
  ]

  return (
    <nav className="bg-white border-b border-gray-200 shadow-sm sticky top-0 z-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <div className="flex items-center gap-8">
            <Link href="/" className="group flex items-center gap-2 transition-all duration-300">
              <Image src="/icons/polyicon.svg" alt="Polylite" width={28} height={28} className="group-hover:drop-shadow-[0_0_10px_rgba(20,184,166,0.7)] transition-all duration-300" />
              <span className="text-[22px] font-extrabold tracking-tight bg-gradient-to-r from-teal-500 via-cyan-500 to-blue-500 bg-clip-text text-transparent group-hover:from-teal-400 group-hover:via-emerald-400 group-hover:to-cyan-400 transition-all duration-300">
                Polylite
              </span>
            </Link>

            <div className="flex gap-4">
              {links.map((link) => {
                const Icon = link.icon
                const isActive = pathname === link.href

                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-300 relative overflow-hidden ${
                      isActive ? 'text-primary-700' : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {link.label}
                    {isActive && (
                      <span className="absolute bottom-0 left-0 w-full h-0.5 bg-primary-500 transition-all duration-300" />
                    )}
                  </Link>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </nav>
  )
}
