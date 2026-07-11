import { NextRequest, NextResponse } from 'next/server'
import { metarTraderRepository } from '@/database/repositories/metar-trader-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const limit = Number(request.nextUrl.searchParams.get('limit') ?? '40')
  return NextResponse.json({ success: true, events: metarTraderRepository.listSourceEvents(limit) })
}
