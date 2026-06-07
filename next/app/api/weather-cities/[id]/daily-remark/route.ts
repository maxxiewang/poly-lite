import { NextRequest, NextResponse } from 'next/server'

import { weatherCityRepository, type WeatherCityDailyRemarkRow } from '@/database/repositories/weather-city-repository'

export const dynamic = 'force-dynamic'

function parseIds(params: { id: string }) {
  const cityId = Number(params.id)
  if (!Number.isInteger(cityId) || cityId <= 0) return null
  return { cityId }
}

function parseDate(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  return value
}

function mapRemark(row: WeatherCityDailyRemarkRow | undefined) {
  if (!row) return null
  return {
    id: row.id,
    cityId: row.city_id,
    date: row.target_local_date,
    remark: row.remark,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const ids = parseIds(params)
    if (!ids) return NextResponse.json({ success: false, error: 'invalid city id' }, { status: 400 })

    const date = parseDate(request.nextUrl.searchParams.get('date'))
    if (!date) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    return NextResponse.json({
      success: true,
      dailyRemark: mapRemark(weatherCityRepository.getDailyRemark(ids.cityId, date)),
    })
  } catch (error) {
    console.error('[weather-cities] failed to get daily remark', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to get daily remark',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const ids = parseIds(params)
    if (!ids) return NextResponse.json({ success: false, error: 'invalid city id' }, { status: 400 })

    const body = (await request.json().catch(() => ({}))) as { date?: unknown; remark?: unknown }
    const date = parseDate(typeof body.date === 'string' ? body.date : null)
    if (!date) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    const remark = typeof body.remark === 'string' ? body.remark.trim() : ''
    const row = weatherCityRepository.upsertDailyRemark(ids.cityId, date, remark)
    if (!row) return NextResponse.json({ success: false, error: 'city not found' }, { status: 404 })

    return NextResponse.json({
      success: true,
      dailyRemark: mapRemark(row),
    })
  } catch (error) {
    console.error('[weather-cities] failed to save daily remark', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to save daily remark',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
