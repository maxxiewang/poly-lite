import { NextResponse } from 'next/server'
import { metarTraderService } from '@/services/metar-trader/metar-trader-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  return NextResponse.json(metarTraderService.getStatus())
}
