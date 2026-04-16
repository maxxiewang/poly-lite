import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'

export const dynamic = 'force-dynamic'

const GEOVIS_HOURLY_URL = 'https://api.open.geovisearth.com/v2/cn/hourly/basic'
const GEOVIS_TOKEN = process.env.GEOVIS_TOKEN || '1773b5754a36d8f057b2d284bd8030e2'

type GeovisHourlyBasicResponse = {
  status?: number
  message?: string
  date?: {
    time?: string
    timeZone?: string
  }
  result?: {
    start?: string
    end?: string
    size?: number
    datas?: Array<{
      fc_time?: string
      wp?: string
      tem?: number | null
      ws?: number | null
      ws_desc?: string | null
      wd?: number | null
      wd_desc?: string | null
    }>
  }
}

function formatLocalDateKey(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function getLocalHour(date: Date, timeZone: string) {
  const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    hour12: false,
  }).format(date)
  return Number(hour)
}

function formatGeovisForecastTime(value: string | undefined) {
  if (!value || value.length !== 10) return null
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:00:00`
}

function formatHourLabel(isoLike: string) {
  const timePart = isoLike.split('T')[1]
  return timePart ? timePart.slice(0, 5) : isoLike
}

function toNum(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((item) => item.id === cityId)

    if (!city) {
      return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })
    }

    if (city.timezone !== 'Asia/Shanghai') {
      return NextResponse.json({ success: false, error: 'GEOVIS 仅对 Asia/Shanghai 城市开放' }, { status: 400 })
    }

    if (city.latitude == null || city.longitude == null) {
      return NextResponse.json({ success: false, error: 'Missing city coordinates' }, { status: 400 })
    }

    const query = new URLSearchParams({
      location: `${city.longitude},${city.latitude}`,
      token: GEOVIS_TOKEN,
    })

    const response = await fetch(`${GEOVIS_HOURLY_URL}?${query.toString()}`, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'poly-lite-weather-analysis/0.1',
        Accept: 'application/json',
      },
    })
    const payload = (await response.json()) as GeovisHourlyBasicResponse

    if (!response.ok) {
      return NextResponse.json(
        {
          success: false,
          error: 'GEOVIS request failed',
          detail: JSON.stringify(payload),
        },
        { status: response.status },
      )
    }

    if (payload.status !== 0) {
      return NextResponse.json(
        {
          success: false,
          error: payload.message || 'GEOVIS returned a non-zero status',
          detail: JSON.stringify(payload),
        },
        { status: 502 },
      )
    }

    const now = new Date()
    const localToday = formatLocalDateKey(now, city.timezone)
    const currentHour = getLocalHour(now, city.timezone)
    const cutoffHour = 18

    const rows = (payload.result?.datas ?? [])
      .map((item) => {
        const isoLike = formatGeovisForecastTime(item.fc_time)
        const hour = isoLike ? Number(isoLike.slice(11, 13)) : null
        return {
          time: isoLike,
          localTime: isoLike ? formatHourLabel(isoLike) : '--',
          localDate: isoLike ? isoLike.slice(0, 10) : null,
          hour,
          wp: item.wp ?? null,
          tem: toNum(item.tem),
          ws: toNum(item.ws),
          ws_desc: item.ws_desc ?? null,
          wd: toNum(item.wd),
          wd_desc: item.wd_desc ?? null,
        }
      })
      .filter((item) => item.time && item.localDate === localToday)
      .filter((item) => item.hour !== null && item.hour >= currentHour && item.hour <= cutoffHour)

    return NextResponse.json({
      success: true,
      data: {
        cityId: city.id,
        cityName: city.nameEn,
        airportCode: city.airportCode ?? null,
        timezone: city.timezone,
        generatedAt: new Date().toISOString(),
        requestTime: payload.date?.time ?? null,
        rangeLabel: currentHour <= cutoffHour ? `${String(currentHour).padStart(2, '0')}:00 - 18:00` : '当前已过 18:00',
        coords: {
          lat: city.latitude,
          lon: city.longitude,
        },
        rows,
      },
    })
  } catch (error) {
    console.error('[weather-analysis][geovis] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load GEOVIS hourly forecast',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
