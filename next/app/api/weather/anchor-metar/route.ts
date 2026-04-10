import { NextRequest, NextResponse } from 'next/server'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

export const dynamic = 'force-dynamic'

const CITY_CONFIG: Record<string, { stationId: string; timezone: string; label: string }> = {
  chengdu: { stationId: 'ZUUU', timezone: 'Asia/Shanghai', label: 'ZUUU' },
  beijing: { stationId: 'ZBAA', timezone: 'Asia/Shanghai', label: 'ZBAA' },
  toronto: { stationId: 'CYYZ', timezone: 'America/Toronto', label: 'CYYZ' },
  munich: { stationId: 'EDDM', timezone: 'Europe/Berlin', label: 'EDDM' },
  madrid: { stationId: 'LEMD', timezone: 'Europe/Madrid', label: 'LEMD' },
}

function localDateKey(timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export async function GET(request: NextRequest) {
  try {
    const cityKey = request.nextUrl.searchParams.get('cityKey') || ''
    const config = CITY_CONFIG[cityKey]
    if (!config) {
      return NextResponse.json(
        { success: false, error: `Unsupported cityKey: ${cityKey}` },
        { status: 400 }
      )
    }

    const localDate = localDateKey(config.timezone)
    const rows = weatherObservationRepository.getObservationsBySourceStationForLocalDate(
      cityKey,
      'metar',
      config.stationId,
      localDate
    ) as Array<Record<string, unknown>>

    return NextResponse.json({
      success: true,
      cityKey,
      stationId: config.stationId,
      localDate,
      rows,
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to load anchor METAR history',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
