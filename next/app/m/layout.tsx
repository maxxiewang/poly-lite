import { MobileNav } from '@/components/mobile/MobileNav'

export default function MobileLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background flex flex-col pb-16 text-foreground">
      <main className="flex-1 flex flex-col">{children}</main>
      <MobileNav />
    </div>
  )
}
