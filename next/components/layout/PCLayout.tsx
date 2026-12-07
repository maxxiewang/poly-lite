'use client'
import { Navigation } from './Navigation'

export function PCLayout({ children, terminal }: { children: React.ReactNode; terminal?: 'market' | 'sweep' | 'stop' | 'logs' }) {
  return (
    <>
      <Navigation terminal={terminal} />
      <main data-weather-terminal={terminal} className="min-h-screen bg-background pt-12">
        {children}
      </main>
    </>
  )
}
