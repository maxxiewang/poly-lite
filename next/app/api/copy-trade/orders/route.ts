import { NextRequest, NextResponse } from 'next/server'
import { copyTradeRepository } from '@/database/repositories/copy-trade-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const limit = Number(request.nextUrl.searchParams.get('limit') ?? '100')
  return NextResponse.json({ success: true, orders: copyTradeRepository.listOrders(limit) })
}
