import { Suspense } from 'react'
import { MobileSignalsList } from '@/components/mobile/MobileSignalsList'

export default function MobileSignalsPage() {
  return (
    <Suspense fallback={<div className="p-3 text-center">加载中...</div>}>
      <MobileSignalsList />
    </Suspense>
  )
}
