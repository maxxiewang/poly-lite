'use client'

import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'

export function Navigation() {
  const pathname = usePathname()

  const links = [
    { href: '/crypto-strategies', label: 'Crypto策略' },
    { href: '/focus-weather', label: '重点天气' },
    { href: '/weather-agent', label: '天气Agent' },
    { href: '/model-agreement', label: '模型交易' },
    { href: '/model-fuse', label: '模型熔断' },
    { href: '/weather-analysis', label: '气象分析' },
    { href: '/sql', label: 'SQL' },
    { href: '/logs', label: '日志' },
  ]

  const activeHref =
    links
      .map((link) => link.href)
      .sort((left, right) => right.length - left.length)
      .find((href) => pathname === href || pathname.startsWith(`${href}/`)) ?? (pathname === '/' ? '/crypto-strategies' : null)

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-white border-b border-gray-200 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <Link href="/" className="group flex items-center gap-2 transition-all duration-300">
            <Image
              src="/icons/polyicon.svg"
              alt="Polylite"
              width={28}
              height={28}
              className="group-hover:drop-shadow-[0_0_10px_rgba(20,184,166,0.7)] transition-all duration-300"
            />
            <span className="text-[22px] font-extrabold tracking-tight bg-gradient-to-r from-teal-500 via-cyan-500 to-blue-500 bg-clip-text text-transparent group-hover:from-teal-400 group-hover:via-emerald-400 group-hover:to-cyan-400 transition-all duration-300">
              Polylite
            </span>
          </Link>

          <div className="flex-1 flex items-center justify-start pl-[30px]">
            <div className="flex items-center gap-6">
              {links.map((link) => {
                const isActive = activeHref === link.href

                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`inline-flex items-center justify-center px-4 py-2 rounded-lg text-[14px] font-medium transition-all duration-200 relative overflow-hidden cursor-pointer ${
                      isActive ? 'bg-teal-50 text-teal-700' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                    }`}
                  >
                    {link.label}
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
