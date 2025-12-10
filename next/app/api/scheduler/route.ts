import { NextRequest, NextResponse } from 'next/server'
import { getSchedulerStatus, startScheduler, stopScheduler } from '@/services/scheduler-service'
import { SchedulerType } from '@/database/repositories/scheduler-repository'

/**
 * GET /api/scheduler?type=auto_collect
 * 获取定时任务状态
 */
export async function GET(request: NextRequest) {
  try {
    const type = (request.nextUrl.searchParams.get('type') || 'auto_collect') as SchedulerType
    const status = getSchedulerStatus(type)
    return NextResponse.json(status)
  } catch (error) {
    return NextResponse.json(
      { error: '获取状态失败', details: String(error) },
      { status: 500 }
    )
  }
}

/**
 * POST /api/scheduler
 * 启动/停止定时任务
 * body: { type: 'auto_collect' | 'profile_refresh', action: 'start' | 'stop' }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { type = 'auto_collect', action } = body

    if (!['auto_collect', 'profile_refresh'].includes(type)) {
      return NextResponse.json({ error: '无效的任务类型' }, { status: 400 })
    }

    if (action === 'start') {
      const result = startScheduler(type as SchedulerType)
      return NextResponse.json(result)
    } else if (action === 'stop') {
      const result = stopScheduler(type as SchedulerType)
      return NextResponse.json(result)
    } else {
      return NextResponse.json({ error: '无效的操作，必须是 start 或 stop' }, { status: 400 })
    }
  } catch (error) {
    return NextResponse.json(
      { error: '操作失败', details: String(error) },
      { status: 500 }
    )
  }
}
