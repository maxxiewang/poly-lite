import { NextRequest, NextResponse } from 'next/server'
import { hkoTemperatureRepository } from '@/database/repositories/hko-temperature-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const limit = Number(request.nextUrl.searchParams.get('limit') ?? '100')
  return NextResponse.json({ success: true, polls: hkoTemperatureRepository.listPolls(limit), windows: hkoTemperatureRepository.listReportWindows(30) })
}
