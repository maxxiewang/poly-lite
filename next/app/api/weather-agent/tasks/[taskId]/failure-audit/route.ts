import { NextResponse } from 'next/server'

import { getWeatherAgentFailureAudit } from '@/services/weather-agent/weather-agent-client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: Request, context: { params: Promise<{ taskId: string }> }) {
  try {
    const { taskId } = await context.params
    const audit = await getWeatherAgentFailureAudit(taskId)
    return NextResponse.json({ success: true, audit })
  } catch (error) {
    console.error('[WEATHER-AGENT][API] failed to read failure audit', error)
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : '无法读取Weather Agent失败审计' }, { status: 502 })
  }
}
