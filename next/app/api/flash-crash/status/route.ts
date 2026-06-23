import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  weatherShadowService.ensureTables()
  return NextResponse.json({
    success: true,
    status: weatherShadowService.getStatus(),
  })
}
