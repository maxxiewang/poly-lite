import { NextRequest, NextResponse } from 'next/server'

import { weatherCityRepository, type WeatherCityDailyRemarkRow } from '@/database/repositories/weather-city-repository'

export const dynamic = 'force-dynamic'

function parseCityKey(value: string | null | undefined) {
  const cityKey = value?.trim().toUpperCase()
  if (!cityKey || !/^[A-Z0-9]{4}$/.test(cityKey)) return null
  return cityKey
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
    cityKey: row.city_key,
    date: row.target_local_date,
    remark: row.remark,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const cityKey = parseCityKey(request.nextUrl.searchParams.get('cityKey') ?? params.id)
    if (!cityKey) return NextResponse.json({ success: false, error: 'cityKey must be a 4-character airport code' }, { status: 400 })

    const date = parseDate(request.nextUrl.searchParams.get('date'))
    if (!date) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    return NextResponse.json({
      success: true,
      dailyRemark: mapRemark(weatherCityRepository.getDailyRemarkByCityKey(cityKey, date)),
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
    const body = (await request.json().catch(() => ({}))) as { cityKey?: unknown; date?: unknown; remark?: unknown }
    const cityKey = parseCityKey(typeof body.cityKey === 'string' ? body.cityKey : params.id)
    if (!cityKey) return NextResponse.json({ success: false, error: 'cityKey must be a 4-character airport code' }, { status: 400 })

    const date = parseDate(typeof body.date === 'string' ? body.date : null)
    if (!date) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    const remark = typeof body.remark === 'string' ? body.remark.trim() : ''
    const row = weatherCityRepository.upsertDailyRemarkByCityKey(cityKey, date, remark)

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
