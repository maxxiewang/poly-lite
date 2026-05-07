import { NextResponse } from 'next/server'

import { weatherCityRepository } from '@/database/repositories/weather-city-repository'

export const dynamic = 'force-dynamic'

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

    const log = weatherCityRepository.appendTradingNote(cityId, note)
    if (!log) {
      return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      tradingNotesLog: log.note,
      tradingNoteUpdatedAt: log.created_at,
      tradingLog: {
        id: log.id,
        note: log.note,
        source: log.source,
        createdAt: log.created_at,
        updatedAt: log.updated_at,
      },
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
