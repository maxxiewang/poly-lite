'use client'
import { Navigation } from './Navigation'

export function PCLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Navigation />
      <main className="pt-16 bg-gray-50 min-h-screen">
        {children}
      </main>
    </>
  )
}
