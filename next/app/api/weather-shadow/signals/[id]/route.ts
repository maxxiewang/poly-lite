import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id)
    if (!Number.isInteger(id)) {
      return NextResponse.json({ success: false, error: 'Invalid signal id' }, { status: 400 })
    }

    const detail = weatherShadowService.getSignalDetail(id)
    if (!detail) {
      return NextResponse.json({ success: false, error: 'Signal not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, ...detail })
  } catch (error) {
    console.error('[weather-shadow][signal] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load weather shadow signal',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
