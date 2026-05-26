import { NextResponse } from 'next/server'
import { getActiveWeatherCities } from '@/services/weather-scheduler'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const cities = getActiveWeatherCities()

    return NextResponse.json({
      success: true,
      data: cities,
      count: cities.length,
    })
  } catch (error) {
    console.error('[weather:cities] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get weather cities',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
