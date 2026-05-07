import { NextResponse } from 'next/server'

import { weatherCityRepository } from '@/database/repositories/weather-city-repository'

export const dynamic = 'force-dynamic'

type RouteParams = {
  params: {
    id: string
    logId: string
  }
}

function parseIds(params: RouteParams['params']) {
  const cityId = Number(params.id)
  const logId = Number(params.logId)
  if (!Number.isFinite(cityId) || !Number.isFinite(logId)) return null
  return { cityId, logId }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const ids = parseIds(params)
    if (!ids) return NextResponse.json({ success: false, error: 'Invalid id' }, { status: 400 })

    const body = (await request.json().catch(() => ({}))) as { note?: unknown }
    const note = typeof body.note === 'string' ? body.note.trim() : ''
    if (!note) return NextResponse.json({ success: false, error: 'note is required' }, { status: 400 })

    const log = weatherCityRepository.updateTradingNote(ids.cityId, ids.logId, note)
    if (!log) return NextResponse.json({ success: false, error: 'Log not found' }, { status: 404 })

    return NextResponse.json({
      success: true,
      tradingLog: {
        id: log.id,
        note: log.note,
        source: log.source,
        createdAt: log.created_at,
        updatedAt: log.updated_at,
      },
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to update trading note',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}

export async function DELETE(_request: Request, { params }: RouteParams) {
  try {
    const ids = parseIds(params)
    if (!ids) return NextResponse.json({ success: false, error: 'Invalid id' }, { status: 400 })

    const deleted = weatherCityRepository.deleteTradingNote(ids.cityId, ids.logId)
    if (!deleted) return NextResponse.json({ success: false, error: 'Log not found' }, { status: 404 })

    return NextResponse.json({ success: true, deletedLogId: ids.logId })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to delete trading note',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
