import { NextResponse } from 'next/server'
import { getWeatherData, hasTemperatureChanged, getTemperatureChange } from '@/services/weather-scheduler'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  { params }: { params: { station: string } }
) {
  const station = params.station.toUpperCase()
  console.log(`[weather:${station}] API request`)

  try {
    const data = getWeatherData(station)

    if (!data) {
      return NextResponse.json(
        {
          success: false,
          error: `No data available for station ${station}`,
        },
        { status: 404 }
      )
    }

    return NextResponse.json({
      success: true,
      data: {
        ...data,
        tempChanged: hasTemperatureChanged(station),
        tempChange: getTemperatureChange(station),
      },
    })
  } catch (error) {
    console.error(`[weather:${station}] API request failed`, error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get weather data',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
