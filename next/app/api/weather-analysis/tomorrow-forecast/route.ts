import { NextResponse } from 'next/server'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { cities } from '@/app/weatherlist/cities'

export const dynamic = 'force-dynamic'

type TomorrowForecastResponse = {
  timelines?: {
    hourly?: Array<{
      time: string
      values: {
        temperature?: number | null
        temperatureApparent?: number | null
        weatherCode?: number | null
      }
    }>
    daily?: Array<{
      time: string
      values: {
        temperatureMax?: number | null
        temperatureMin?: number | null
        temperatureAvg?: number | null
      }
    }>
  }
  location?: {
    lat?: number | null
    lon?: number | null
    name?: string | null
    type?: string | null
  }
}

function formatLocalDateKey(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(isoString))
}

function formatLocalTime(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(isoString))
}

function getTomorrowApiKey() {
  if (process.env.TOMORROW_IO_API_KEY) return process.env.TOMORROW_IO_API_KEY

  try {
    const envPath = path.resolve(process.cwd(), '.env.local')
    const envContent = readFileSync(envPath, 'utf8')
    const match = envContent.match(/^TOMORROW_IO_API_KEY=(.+)$/m)
    return match?.[1]?.trim().replace(/^"|"$/g, '') || ''
  } catch {
    return ''
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((item) => item.id === cityId)

    if (!city) {
      return NextResponse.json(
        { success: false, error: 'City not found' },
        { status: 404 },
      )
    }

    if (city.latitude == null || city.longitude == null) {
      return NextResponse.json(
        { success: false, error: 'Missing city coordinates' },
        { status: 400 },
      )
    }

    const apiKey = getTomorrowApiKey()
    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: 'Missing TOMORROW_IO_API_KEY' },
        { status: 500 },
      )
    }

    const forecastUrl = new URL('https://api.tomorrow.io/v4/weather/forecast')
    forecastUrl.searchParams.set('location', `${city.latitude},${city.longitude}`)
    forecastUrl.searchParams.set('units', 'metric')
    forecastUrl.searchParams.set('apikey', apiKey)

    const response = await fetch(forecastUrl, { cache: 'no-store' })
    const payload = (await response.json()) as TomorrowForecastResponse

    if (!response.ok) {
      return NextResponse.json(
        {
          success: false,
          error: 'Tomorrow.io request failed',
          detail: JSON.stringify(payload),
        },
        { status: response.status },
      )
    }

    const localToday = formatLocalDateKey(new Date().toISOString(), city.timezone)
    const todayHourly = (payload.timelines?.hourly ?? [])
      .filter((entry) => formatLocalDateKey(entry.time, city.timezone) === localToday)
      .map((entry) => ({
        time: entry.time,
        localTime: formatLocalTime(entry.time, city.timezone),
        temperature: entry.values.temperature ?? null,
        apparent: entry.values.temperatureApparent ?? null,
      }))

    const sortedPeakHours = [...todayHourly]
      .filter((entry) => typeof entry.temperature === 'number')
      .sort((left, right) => (right.temperature ?? -999) - (left.temperature ?? -999))
      .slice(0, 3)

    const todayDaily = (payload.timelines?.daily ?? []).find(
      (entry) => formatLocalDateKey(entry.time, city.timezone) === localToday,
    )

    const peakHour = sortedPeakHours[0] ?? null

    return NextResponse.json({
      success: true,
      data: {
        cityId: city.id,
        date: localToday,
        resolvedLocation: payload.location?.name ?? city.airportName ?? city.nameEn,
        coordinates: {
          lat: payload.location?.lat ?? city.latitude,
          lon: payload.location?.lon ?? city.longitude,
        },
        todayHighTempC: todayDaily?.values.temperatureMax ?? peakHour?.temperature ?? null,
        todayLowTempC: todayDaily?.values.temperatureMin ?? null,
        todayAvgTempC: todayDaily?.values.temperatureAvg ?? null,
        peakTimeLocal: peakHour?.localTime ?? null,
        peakHours: sortedPeakHours,
      },
    })
  } catch (error) {
    console.error('[weather-analysis][tomorrow-forecast] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load Tomorrow.io forecast',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
