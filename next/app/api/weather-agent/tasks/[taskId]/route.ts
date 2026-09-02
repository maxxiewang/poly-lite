import { NextResponse } from 'next/server'

import { getWeatherAgentTask } from '@/services/weather-agent/weather-agent-client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: Request, context: { params: Promise<{ taskId: string }> }) {
  try {
    const { taskId } = await context.params
    const task = await getWeatherAgentTask(taskId)
    return NextResponse.json({ success: true, mode: process.env.WEATHER_AGENT_MODE ?? 'shadow', task })
  } catch (error) {
    console.error('[WEATHER-AGENT][API] failed to read task', error)
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : '无法读取Weather Agent任务' }, { status: 502 })
  }
}
