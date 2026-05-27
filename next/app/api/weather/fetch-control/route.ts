import { NextResponse } from 'next/server'
import { weatherDailyFetchControlRepository } from '@/database/repositories/weather-daily-fetch-control-repository'

export const dynamic = 'force-dynamic'

function getTargetDate(): string {
  return new Date().toISOString().split('T')[0]
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { cityId, shouldFetch, reason } = body

    if (typeof cityId !== 'number') {
      return NextResponse.json(
        { success: false, error: 'cityId is required and must be a number' },
        { status: 400 }
      )
    }

    if (typeof shouldFetch !== 'boolean') {
      return NextResponse.json(
        { success: false, error: 'shouldFetch is required and must be a boolean' },
        { status: 400 }
      )
    }

    const targetDate = getTargetDate()
    const finalReason = reason || (shouldFetch ? null : '人工关闭')

    weatherDailyFetchControlRepository.upsert({
      city_id: cityId,
      target_date: targetDate,
      should_fetch: shouldFetch,
      reason: finalReason,
    })

    return NextResponse.json({
      success: true,
      message: shouldFetch ? '已开启抓取' : '已关闭抓取',
      data: {
        cityId,
        targetDate,
        shouldFetch,
        reason: finalReason,
      },
    })
  } catch (error) {
    console.error('[weather:fetch-control] Error:', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to update fetch control',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
