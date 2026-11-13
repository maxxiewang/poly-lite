import { NextRequest, NextResponse } from 'next/server'
import { readSportsMiddleArchive } from '@/sports-middle/archive'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const rawPage = request.nextUrl.searchParams.get('page') ?? '1'
  const page = Number(rawPage)
  if (!Number.isSafeInteger(page) || page < 1) {
    return NextResponse.json({ error: 'Invalid page' }, { status: 400 })
  }
  const eventSlug = request.nextUrl.searchParams.get('eventSlug')?.trim() ?? ''
  if (eventSlug.length > 120) {
    return NextResponse.json({ error: 'Event slug is too long' }, { status: 400 })
  }
  const uniquePairs = request.nextUrl.searchParams.get('uniquePairs') === 'true'
  const profitableOnly = request.nextUrl.searchParams.get('profitableOnly') === 'true'
  const nbaMarket = request.nextUrl.searchParams.get('nbaMarket')
  if (nbaMarket !== null && nbaMarket !== 'spread' && nbaMarket !== 'total') {
    return NextResponse.json({ error: 'Invalid NBA market type' }, { status: 400 })
  }
  return NextResponse.json(readSportsMiddleArchive(page, 20, { eventSlug, uniquePairs, profitableOnly, nbaMarket: nbaMarket ?? undefined }),
    { headers: { 'Cache-Control': 'no-store' } })
}
