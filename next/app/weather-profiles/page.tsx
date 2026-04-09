import { Suspense } from 'react'
import { WeatherProfilesList } from '@/components/weather-profiles/WeatherProfilesList'
import { PCLayout } from '@/components/layout/PCLayout'

export default function WeatherProfilesPage() {
  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <Suspense fallback={<div className="text-center py-8">加载中...</div>}>
            <WeatherProfilesList />
          </Suspense>
        </div>
      </div>
    </PCLayout>
  )
}
