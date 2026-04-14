import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'

export const dynamic = 'force-dynamic'

const AVIATION_TAF_URL = 'https://aviationweather.gov/api/data/taf'

type AviationTafRecord = {
  issueTime?: string
  rawTAF?: string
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

    const response = await fetch(`${AVIATION_TAF_URL}?ids=${city.airportCode}&format=json`, {
      cache: 'no-store',
    })

    if (!response.ok) {
      throw new Error(`AviationWeather returned ${response.status}`)
    }

    const payload = (await response.json()) as AviationTafRecord[]
    const latest = payload
      .filter((record) => record.rawTAF)
      .sort((left, right) => String(right.issueTime || '').localeCompare(String(left.issueTime || '')))[0]

    return NextResponse.json({
      success: true,
      cityId: city.id,
      cityName: city.nameEn,
      airportCode: city.airportCode,
      taf: latest
        ? {
            issued_at_utc: latest.issueTime || null,
            raw_text: latest.rawTAF!,
          }
        : null,
    })
  } catch (error) {
    console.error('[weather-analysis][taf] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取最新 TAF 报文',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
