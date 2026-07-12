import { NextRequest, NextResponse } from 'next/server'
import { reportWindowCaptureRepository } from '@/database/repositories/report-window-capture-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const limit = Number(request.nextUrl.searchParams.get('limit') ?? '100')
  return NextResponse.json({ success: true, orders: reportWindowCaptureRepository.listTradeFollowOrders(limit) })
}
