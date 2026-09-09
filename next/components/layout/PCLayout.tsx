'use client'
import { Navigation } from './Navigation'

export function PCLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Navigation />
      <main className="min-h-screen bg-[#f6f7f6] pt-12">
        {children}
      </main>
    </>
  )
}
