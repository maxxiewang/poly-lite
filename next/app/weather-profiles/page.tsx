import { Suspense } from 'react'
import { WeatherProfilesList } from '@/components/weather-profiles/WeatherProfilesList'
import { PCLayout } from '@/components/layout/PCLayout'

export default function WeatherProfilesPage() {
  return (
    <PCLayout>
      <main className="min-h-[calc(100vh-80px)] bg-gray-50 pt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <Suspense fallback={<div className="text-center py-8">加载中...</div>}>
            <WeatherProfilesList />
          </Suspense>
        </div>
      </main>
    </PCLayout>
  )
}
