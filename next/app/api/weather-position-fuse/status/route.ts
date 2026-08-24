import { NextResponse } from 'next/server'
import { weatherPositionFuseService } from '@/services/weather-position-fuse/weather-position-fuse-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json(weatherPositionFuseService.getStatus())
}
