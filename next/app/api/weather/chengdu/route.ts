import { NextResponse } from 'next/server'
import { collectChengduWeather } from '@/services/weather-collector-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const payload = await collectChengduWeather()
    return NextResponse.json(payload)
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Failed to collect Chengdu weather data',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
