import { NextResponse } from 'next/server'
import { startWeatherScheduler, stopWeatherScheduler, getAllWeatherData } from '@/services/weather-scheduler'

export const dynamic = 'force-dynamic'

let isStarted = false

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const action = searchParams.get('action')

  try {
    switch (action) {
      case 'start':
        if (!isStarted) {
          startWeatherScheduler(15000) // 15秒间隔
          isStarted = true
          return NextResponse.json({
            success: true,
            message: 'Weather scheduler started',
            interval: 15000,
          })
        }
        return NextResponse.json({
          success: true,
          message: 'Weather scheduler already running',
        })

      case 'stop':
        stopWeatherScheduler()
        isStarted = false
        return NextResponse.json({
          success: true,
          message: 'Weather scheduler stopped',
        })

      case 'status':
        return NextResponse.json({
          success: true,
          isRunning: isStarted,
          data: getAllWeatherData(),
        })

      default:
        return NextResponse.json({
          success: false,
          error: 'Invalid action. Use: start, stop, status',
        }, { status: 400 })
    }
  } catch (error) {
    console.error('[weather:scheduler] Error:', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Scheduler operation failed',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
