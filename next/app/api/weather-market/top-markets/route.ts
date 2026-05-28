import { NextResponse } from 'next/server'

import { getTop3ActiveMarketsBySlug } from '@/services/weather-market/top-markets-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const slug = searchParams.get('slug')

    if (!slug) {
      return NextResponse.json(
        { success: false, error: 'Missing slug parameter' },
        { status: 400 },
      )
    }

    const markets = await getTop3ActiveMarketsBySlug(slug)

    return NextResponse.json({
      success: true,
      markets,
    })
  } catch (error) {
    console.error('[weather-market][top-markets] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to fetch top markets',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
