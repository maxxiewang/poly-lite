import { NextResponse } from 'next/server'

import { weatherCityRepository, type WeatherCityRow } from '@/database/repositories/weather-city-repository'

export const dynamic = 'force-dynamic'

function mapWeatherCity(row: WeatherCityRow) {
  return {
    id: row.legacy_id ?? row.id,
    dbId: row.id,
    nameEn: row.name_en,
    nameCn: row.name_cn,
    country: row.country,
    countryEn: row.country_en,
    timezone: row.timezone,
    utcOffset: row.utc_offset ?? '',
    airportName: row.airport_name ?? undefined,
    airportCode: row.airport_code ?? undefined,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    grade: row.grade,
    tradingNotesLog: row.latest_trading_note ?? row.trading_notes_log,
    tradingNoteUpdatedAt: row.latest_trading_note_at,
    sortOrder: row.sort_order,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function GET() {
  try {
    return NextResponse.json({
      success: true,
      cities: weatherCityRepository.listActive().map(mapWeatherCity),
    })
  } catch (error) {
    console.error('[weather-cities] failed to list cities', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load weather cities',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
