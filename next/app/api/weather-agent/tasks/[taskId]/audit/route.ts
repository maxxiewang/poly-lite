import { NextResponse } from 'next/server'

import { getWeatherAgentAudit } from '@/services/weather-agent/weather-agent-client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: Request, context: { params: Promise<{ taskId: string }> }) {
  try {
    const { taskId } = await context.params
    const audit = await getWeatherAgentAudit(taskId)
    return NextResponse.json({ success: true, audit })
  } catch (error) {
    console.error('[WEATHER-AGENT][API] failed to read audit', error)
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : '无法读取Weather Agent审计' }, { status: 502 })
  }
}
