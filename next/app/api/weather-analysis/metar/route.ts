import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'

export const dynamic = 'force-dynamic'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'

type AviationMetarRecord = {
  reportTime?: string
  rawOb?: string
}

function getLocalDateParts(date: Date, timezone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(date)
  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour: Number(lookup.hour),
    minute: Number(lookup.minute),
  }
}

function toLocalTimestamp(utcString: string, timezone: string) {
  const date = new Date(utcString)
  if (Number.isNaN(date.getTime())) return null

  const parts = getLocalDateParts(date, timezone)
  const normalizedHour = parts.hour === 24 ? 0 : parts.hour
  return {
    observed_at_utc: date.toISOString(),
    observed_at_local: `${parts.year}-${parts.month}-${parts.day} ${String(normalizedHour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`,
    localDateKey: `${parts.year}-${parts.month}-${parts.day}`,
    localHour: normalizedHour,
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((entry) => entry.id === cityId)

    if (!city?.airportCode) {
      return NextResponse.json(
        {
          success: false,
          error: '未找到城市或机场代码',
        },
        { status: 400 },
      )
    }

    const response = await fetch(`${AVIATION_METAR_URL}?ids=${city.airportCode}&format=json&hours=24`, {
      cache: 'no-store',
    })

    if (!response.ok) {
      throw new Error(`AviationWeather returned ${response.status}`)
    }

    const payload = (await response.json()) as AviationMetarRecord[]
    const nowParts = getLocalDateParts(new Date(), city.timezone)
    const todayKey = `${nowParts.year}-${nowParts.month}-${nowParts.day}`

    const rows = payload
      .map((record) => {
        const time = toLocalTimestamp(String(record.reportTime || ''), city.timezone)
        if (!time || !record.rawOb) return null
        return {
          ...time,
          raw_text: record.rawOb,
        }
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
      .filter((row) => row.localDateKey === todayKey && row.localHour >= 7)
      .sort((left, right) => right.observed_at_utc.localeCompare(left.observed_at_utc))
      .map(({ localDateKey, localHour, ...row }) => row)

    return NextResponse.json({
      success: true,
      cityId: city.id,
      cityName: city.nameEn,
      airportCode: city.airportCode,
      rows,
    })
  } catch (error) {
    console.error('[weather-analysis][metar] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取机场 METAR 报文',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
