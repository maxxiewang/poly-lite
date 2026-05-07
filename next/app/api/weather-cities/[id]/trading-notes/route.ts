import { NextResponse } from 'next/server'

import { weatherCityRepository } from '@/database/repositories/weather-city-repository'

export const dynamic = 'force-dynamic'

function formatTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const cityId = Number(params.id)
    if (!Number.isFinite(cityId)) {
      return NextResponse.json({ success: false, error: 'Invalid city id' }, { status: 400 })
    }

    const body = (await request.json().catch(() => ({}))) as { note?: unknown }
    const note = typeof body.note === 'string' ? body.note.trim() : ''
    if (!note) {
      return NextResponse.json({ success: false, error: 'note is required' }, { status: 400 })
    }

    const city = weatherCityRepository.appendTradingNote(cityId, `[${formatTimestamp()}] ${note}`)
    if (!city) {
      return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      tradingNotesLog: city.trading_notes_log,
    })
  } catch (error) {
    console.error('[weather-cities] failed to append trading note', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to append trading note',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
