'use client'
import { Navigation } from './Navigation'

export function PCLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Navigation />
      {children}
    </>
  )
}
