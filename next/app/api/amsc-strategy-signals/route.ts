import { NextRequest, NextResponse } from 'next/server'
import { amscStrategySignalRepository } from '@/database/repositories/amsc-strategy-signal-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function parseLimit(value: string | null) {
  const parsed = Number.parseInt(value ?? '100', 10)
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 500) : 100
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const strategyCode = searchParams.get('strategyCode')?.trim() || null
    const eventType = searchParams.get('eventType')?.trim() || null

    return NextResponse.json({
      success: true,
      runtime: amscStrategySignalRepository.getRuntimeStatus(),
      connections: amscStrategySignalRepository.listConnections(10),
      events: amscStrategySignalRepository.listEvents({
        limit: parseLimit(searchParams.get('limit')),
        strategyCode,
        eventType,
      }),
    })
  } catch (error) {
    console.error('[amsc-strategy-signals] failed to read archived events', error)
    return NextResponse.json({ success: false, error: '读取策略信号归档失败' }, { status: 500 })
  }
}
