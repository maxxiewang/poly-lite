import { readFileSync } from 'fs'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'

export const dynamic = 'force-dynamic'

type WeatherCityLocation = {
  id: number
  name_cn: string
  name_en: string
  airport_code: string
  latitude: number | null
  longitude: number | null
  timezone: string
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

function formatLocalTime(iso: string | null | undefined, timezone: string) {
  if (!iso) return null
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return null

  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(' ', 'T')
}

export async function GET(request: NextRequest) {
  try {
    const cityKey = request.nextUrl.searchParams.get('cityKey')?.trim().toUpperCase()

    if (!cityKey) {
      return NextResponse.json({ success: false, error: 'cityKey is required' }, { status: 400 })
    }

    const apiKey = getTomorrowApiKey()
    if (!apiKey) {
      return NextResponse.json({ success: false, error: 'Missing TOMORROW_IO_API_KEY' }, { status: 500 })
    }

    const db = getDatabase()
    const city = db
      .prepare(
        `
          SELECT id, name_cn, name_en, airport_code, latitude, longitude, timezone
          FROM weather_cities
          WHERE UPPER(airport_code) = ?
            AND is_active = 1
          LIMIT 1
        `,
      )
      .get(cityKey) as WeatherCityLocation | undefined

    if (!city) {
      return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })
    }

    if (city.latitude == null || city.longitude == null) {
      return NextResponse.json({ success: false, error: 'City coordinates are missing' }, { status: 400 })
    }

    const url = new URL('https://api.tomorrow.io/v4/weather/realtime')
    url.searchParams.set('location', `${city.latitude},${city.longitude}`)
    url.searchParams.set('units', 'metric')
    url.searchParams.set('apikey', apiKey)

    const response = await fetch(url, {
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'accept-encoding': 'deflate, gzip, br',
      },
    })
    const payload = await response.json()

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

    return NextResponse.json({
      success: true,
      city: {
        id: city.id,
        nameCn: city.name_cn,
        nameEn: city.name_en,
        airportCode: city.airport_code,
        timezone: city.timezone,
        requestedLocation: `${city.latitude},${city.longitude}`,
      },
      data: {
        time: payload.data?.time ?? null,
        localTime: formatLocalTime(payload.data?.time, city.timezone),
        values: payload.data?.values ?? null,
        location: payload.location ?? null,
      },
    })
  } catch (error) {
    console.error('[weather:tomorrow-realtime] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load Tomorrow.io realtime weather',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
