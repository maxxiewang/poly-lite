import { Suspense } from 'react'
import { MobileMonitorList } from '@/components/mobile/MobileMonitorList'

export default function MobileMonitorPage() {
  return (
    <Suspense fallback={<div className="p-3 text-center">加载中...</div>}>
      <MobileMonitorList />
    </Suspense>
  )
}
