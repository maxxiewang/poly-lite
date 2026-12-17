import { readReview } from '@/app/sports-arbitrage/review'
import { PCLayout } from '@/components/layout/PCLayout'
import ArbitrageDashboard from './ArbitrageDashboard'

export const dynamic = 'force-dynamic'

export default function ArbitragePage() {
  return (
    <PCLayout>
      <ArbitrageDashboard review={readReview()} />
    </PCLayout>
  )
}
