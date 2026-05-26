import { NextResponse } from 'next/server'
import { getAllWeatherData, hasTemperatureChanged, getTemperatureChange } from '@/services/weather-scheduler'

export const dynamic = 'force-dynamic'

export async function GET() {
  console.log('[weather:all] API request')

  try {
    const allData = getAllWeatherData()

    // 添加温度变化标记
    const result = Object.entries(allData).map(([station, data]) => ({
      station,
      ...data,
      tempChanged: hasTemperatureChanged(station),
      tempChange: getTemperatureChange(station),
    }))

    return NextResponse.json({
      success: true,
      data: result,
      count: result.length,
    })
  } catch (error) {
    console.error('[weather:all] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get weather data',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
