import { NextRequest, NextResponse } from 'next/server'

import { listWeatherAgentTasks, submitWeatherAgentTask, type WeatherAgentTaskStatus } from '@/services/weather-agent/weather-agent-client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  try {
    const station = request.nextUrl.searchParams.get('station')?.trim().toUpperCase() || undefined
    const rawStatus = request.nextUrl.searchParams.get('status')?.trim().toUpperCase()
    const status = rawStatus && ['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'].includes(rawStatus)
      ? rawStatus as WeatherAgentTaskStatus
      : undefined
    const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? '100')
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 100
    const rawOffset = Number(request.nextUrl.searchParams.get('offset') ?? '0')
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0
    const tasks = await listWeatherAgentTasks({ station, status, limit, offset })
    return NextResponse.json({ success: true, mode: process.env.WEATHER_AGENT_MODE ?? 'shadow', tasks })
  } catch (error) {
    console.error('[WEATHER-AGENT][API] failed to list tasks', error)
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : '无法读取Weather Agent任务' }, { status: 502 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as Partial<{ request_id: string; station: string; threshold_c: number; model_profile: 'flash' | 'tencent_pro' }>
    if (body.model_profile !== undefined && !['flash', 'tencent_pro'].includes(body.model_profile)) {
      return NextResponse.json({ success: false, error: '不支持的模型通道' }, { status: 400 })
    }
    if (!body.request_id || !body.station || typeof body.threshold_c !== 'number' || !Number.isFinite(body.threshold_c)) {
      return NextResponse.json({ success: false, error: 'request_id、station和有限threshold_c为必填项' }, { status: 400 })
    }
    const task = await submitWeatherAgentTask({
      request_id: body.request_id,
      station: body.station.trim().toUpperCase(),
      threshold_c: body.threshold_c,
      model_profile: body.model_profile ?? 'flash',
    })
    return NextResponse.json({ success: true, mode: process.env.WEATHER_AGENT_MODE ?? 'shadow', task }, { status: 202 })
  } catch (error) {
    console.error('[WEATHER-AGENT][API] failed to submit task', error)
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : '无法提交Weather Agent任务' }, { status: 502 })
  }
}
