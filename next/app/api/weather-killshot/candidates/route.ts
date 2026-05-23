import { NextResponse } from 'next/server'

import { normalizeKillshotRegions, weatherKillshotService } from '@/services/weather-killshot/killshot-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityIdParam = searchParams.get('cityId')
    const result = await weatherKillshotService.scan({
      force: searchParams.get('refresh') === '1',
      regions: normalizeKillshotRegions(searchParams.get('regions')),
      dateSlug: searchParams.get('date') || undefined,
      cityId: cityIdParam ? Number(cityIdParam) : null,
    })

    return NextResponse.json(result)
  } catch (error) {
    console.error('[weather-killshot][candidates] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to scan killshot candidates',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
