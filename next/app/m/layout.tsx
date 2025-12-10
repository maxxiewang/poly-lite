'use client'
import { Toaster } from 'sonner'
import { MobileNav } from '@/components/mobile/MobileNav'

export default function MobileLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-100 pb-16">
      {children}
      <MobileNav />
      <Toaster position="top-center" richColors />
    </div>
  )
}
