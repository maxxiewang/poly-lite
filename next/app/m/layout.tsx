'use client'
import { MobileNav } from '@/components/mobile/MobileNav'

export default function MobileLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col pb-14">
      <main className="flex-1 flex flex-col">{children}</main>
      <MobileNav />
    </div>
  )
}
