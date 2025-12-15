/**
 * LLM 日志 API
 * GET /api/llm-logs - 获取日志列表
 * GET /api/llm-logs?event_id=xxx - 按事件ID获取
 */
import { NextRequest, NextResponse } from 'next/server'
import { llmLogRepository } from '@/database/repositories/llm-log-repository'

// 标记为动态路由，避免静态生成错误
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const eventId = searchParams.get('event_id')
    const limit = parseInt(searchParams.get('limit') || '50')
    const offset = parseInt(searchParams.get('offset') || '0')
    if (eventId) {
      const logs = llmLogRepository.getByEventId(eventId)
      return NextResponse.json({ logs })
    }
    const logs = llmLogRepository.getList(limit, offset)
    const stats = llmLogRepository.getStats()
    return NextResponse.json({ logs, stats })
  } catch (error) {
    console.error('[LLM Logs API] 错误:', error)
    return NextResponse.json(
      { error: '获取日志失败', message: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    )
  }
}
