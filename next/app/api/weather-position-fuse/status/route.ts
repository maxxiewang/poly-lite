import { NextResponse } from 'next/server'
import { weatherPositionFuseService } from '@/services/weather-position-fuse/weather-position-fuse-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({ success: true, ...weatherPositionFuseService.getStatus() })
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { sellEnabled?: unknown }
    if (typeof body.sellEnabled !== 'boolean') {
      return NextResponse.json({ success: false, error: 'sellEnabled 必须是 boolean' }, { status: 400 })
    }
    const control = weatherPositionFuseService.setSellEnabled(body.sellEnabled)
    return NextResponse.json({
      success: true,
      sellEnabled: control.enabled,
      sellControlUpdatedAt: control.updatedAt,
    })
  } catch (error) {
    console.error('[WEATHER-POSITION-FUSE][API] failed to update sell control', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '熔断卖出开关更新失败',
    }, { status: 500 })
  }
}
