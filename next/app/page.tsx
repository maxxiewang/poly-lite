import { Suspense } from 'react'
import { EventsList } from '@/components/events/EventsList'
import { PCLayout } from '@/components/layout/PCLayout'

export default function Home() {
  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)]">
        <div className="mx-4">
          <div className="max-w-7xl mx-auto py-4">
            <Suspense fallback={<div className="text-center py-8">加载中...</div>}>
              <EventsList />
            </Suspense>
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
