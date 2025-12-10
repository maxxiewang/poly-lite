import { Suspense } from 'react'
import { EventsList } from '@/components/events/EventsList'
import { PCLayout } from '@/components/layout/PCLayout'

export default function Home() {
  return (
    <PCLayout>
      <main className="min-h-screen bg-gray-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <Suspense fallback={<div className="text-center py-8">加载中...</div>}>
            <EventsList />
          </Suspense>
        </div>
      </main>
    </PCLayout>
  )
}
