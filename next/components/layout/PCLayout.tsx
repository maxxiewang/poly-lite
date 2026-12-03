'use client'
import { Navigation } from './Navigation'

export function PCLayout({ children, terminal }: { children: React.ReactNode; terminal?: 'market' | 'sweep' }) {
  return (
    <>
      <Navigation />
      <main data-weather-terminal={terminal} className="min-h-screen bg-background pt-12">
        {children}
      </main>
    </>
  )
}
