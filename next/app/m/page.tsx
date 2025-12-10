import { Suspense } from 'react'
import { MobileEventsList } from '@/components/mobile/MobileEventsList'

export default function MobileHomePage() {
  return (
    <Suspense fallback={<div className="p-4 text-center text-gray-500">加载中...</div>}>
      <MobileEventsList />
    </Suspense>
  )
}
