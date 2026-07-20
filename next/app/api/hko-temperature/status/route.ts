import { NextResponse } from 'next/server'
import { hkoTemperatureService } from '@/services/hko-temperature/hko-temperature-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  return NextResponse.json(hkoTemperatureService.getStatus())
}
