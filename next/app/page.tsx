import { Suspense } from 'react'
import { EventsList } from '@/components/events/EventsList'
import { PCLayout } from '@/components/layout/PCLayout'

export default function Home() {
  return (
    <PCLayout>
      <main className="min-h-[calc(100vh-80px)] bg-gray-50 pt-20">
        <div className="mx-4">
          <div className="max-w-7xl mx-auto py-4">
            <Suspense fallback={<div className="text-center py-8">加载中...</div>}>
              <EventsList />
            </Suspense>
          </div>
        </div>
      </main>
    </PCLayout>
  )
}
