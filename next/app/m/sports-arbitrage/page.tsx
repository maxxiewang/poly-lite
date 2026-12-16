import { readReview } from '@/app/sports-arbitrage/review'
import ArbitrageDashboard from '@/app/sports-arbitrage/ArbitrageDashboard'

export const dynamic = 'force-dynamic'

export default function MobileArbitragePage() {
  return <ArbitrageDashboard review={readReview()} />
}
