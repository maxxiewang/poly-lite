/**
 * LLM 日志详情 API
 * GET /api/llm-logs/[id] - 获取单条日志详情
 */
import { NextRequest, NextResponse } from 'next/server'
import { llmLogRepository } from '@/database/repositories/llm-log-repository'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    llmLogRepository.initTable()
    const logId = parseInt(id)
    if (isNaN(logId)) {
      return NextResponse.json({ error: '无效的日志ID' }, { status: 400 })
    }
    const log = llmLogRepository.getById(logId)
    if (!log) {
      return NextResponse.json({ error: '日志不存在' }, { status: 404 })
    }
    return NextResponse.json({ log })
  } catch (error) {
    console.error('[LLM Log Detail API] 错误:', error)
    return NextResponse.json(
      { error: '获取日志失败', message: error instanceof Error ? error.message : '未知错误' },
      { status: 500 }
    )
  }
}
