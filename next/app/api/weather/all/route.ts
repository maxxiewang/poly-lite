import { NextResponse } from 'next/server'
import {
  getActiveWeatherCities,
  getAllWeatherData,
  hasTemperatureChanged,
  getTemperatureChange,
  getMetarTempChange,
} from '@/services/weather-scheduler'
import { weatherDailyFetchControlRepository } from '@/database/repositories/weather-daily-fetch-control-repository'

export const dynamic = 'force-dynamic'

function getTargetDate(): string {
  return new Date().toISOString().split('T')[0]
}

export async function GET() {
  console.log('[weather:all] API request')

  try {
    const allData = getAllWeatherData()
    const cities = getActiveWeatherCities()
    const targetDate = getTargetDate()
    const fetchControls = weatherDailyFetchControlRepository.listByDate(targetDate)
    const fetchControlMap = new Map(fetchControls.map((row) => [row.city_id, row]))

    const result = cities.map((city) => {
      const station = city.airportCode
      const data = allData[station]
      const persistedFetchControl = fetchControlMap.get(city.id)
      const fetchControl = persistedFetchControl
        ? {
          cityId: city.id,
          targetDate,
          shouldFetch: Boolean(persistedFetchControl.should_fetch),
          reason: persistedFetchControl.reason ?? null,
          updatedAt: persistedFetchControl.updated_at ?? null,
        }
        : null

      return {
        city,
        station,
        ...data,
        fetchControl,
        tempChanged: data ? hasTemperatureChanged(station) : false,
        tempChange: data ? getTemperatureChange(station) : { changed: false, direction: null, from: null, to: null },
        metarTempChange: data ? getMetarTempChange(station) : { changed: false, direction: null, from: null, to: null },
      }
    })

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
