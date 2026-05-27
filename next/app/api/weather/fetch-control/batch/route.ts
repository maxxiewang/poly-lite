import { NextResponse } from 'next/server'
import { weatherDailyFetchControlRepository } from '@/database/repositories/weather-daily-fetch-control-repository'
import { weatherCityRepository } from '@/database/repositories/weather-city-repository'

export const dynamic = 'force-dynamic'

function getTargetDate(): string {
  return new Date().toISOString().split('T')[0]
}

function getRegionByTimezone(timezone: string): string {
  if (timezone.startsWith('Asia/')) return 'asia'
  if (timezone.startsWith('Europe/')) return 'europe'
  if (timezone.startsWith('America/')) return 'americas'
  return 'other'
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { region, shouldFetch, reason } = body

    if (!region || typeof region !== 'string') {
      return NextResponse.json(
        { success: false, error: 'region is required' },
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
    const cities = weatherCityRepository.listActive()
    const finalReason = reason || (shouldFetch ? null : '批量关闭')

    let updatedCount = 0
    const updatedCities: string[] = []

    for (const city of cities) {
      const cityRegion = getRegionByTimezone(city.timezone)
      
      if (region === 'all' || cityRegion === region) {
        weatherDailyFetchControlRepository.upsert({
          city_id: city.id,
          target_date: targetDate,
          should_fetch: shouldFetch,
          reason: finalReason,
        })
        updatedCount++
        updatedCities.push(`${city.name_cn || city.name_en}(${city.airport_code})`)
      }
    }

    return NextResponse.json({
      success: true,
      message: shouldFetch ? '已批量开启抓取' : '已批量关闭抓取',
      data: {
        region,
        targetDate,
        shouldFetch,
        reason: finalReason,
        updatedCount,
        updatedCities,
      },
    })
  } catch (error) {
    console.error('[weather:fetch-control:batch] Error:', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Batch update failed',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
