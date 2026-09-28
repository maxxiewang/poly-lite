import { NextResponse } from 'next/server'
import { readDashboardState } from '@/sports-middle/status'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  return NextResponse.json({ success: true, rules: { shares: 5, minLegPrice: .4,
    maxLegPrice: .64, preferredMinLegPrice: .45, preferredMaxLegPrice: .59,
    maxAllInCost: 1.04, maxUnwindLossPerShare: .04 }, ...readDashboardState() },
  { headers: { 'Cache-Control': 'no-store' } })
}
