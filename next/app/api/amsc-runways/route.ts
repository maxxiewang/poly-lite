import { NextRequest, NextResponse } from 'next/server'

import { amscRunwayRepository } from '@/database/repositories/amsc-runway-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function parseLimit(value: string | null) {
  const parsed = Number.parseInt(value ?? '100', 10)
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 500) : 100
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const cityCode = searchParams.get('cityCode')?.trim().toUpperCase() || null
    return NextResponse.json({
      success: true,
      runtime: amscRunwayRepository.getRuntimeStatus(),
      connections: amscRunwayRepository.listConnections(10),
      observations: amscRunwayRepository.listObservations({ limit: parseLimit(searchParams.get('limit')), cityCode }),
    })
  } catch (error) {
    console.error('[amsc-runways] failed to read archived observations', error)
    return NextResponse.json({ success: false, error: '读取跑道归档失败' }, { status: 500 })
  }
}
