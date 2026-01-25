import { NextRequest, NextResponse } from 'next/server'
import { smartMoneyService } from '@/services/smart-money-service'
import { smartMoneyPositionRepository } from '@/database/repositories/smart-money-position-repository'

/**
 * GET /api/smart-money
 * 获取所有活跃比赛的聪明钱汇总
 * 
 * Query params:
 * - eventIds: 逗号分隔的 eventId 列表（可选，不传则返回所有）
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const eventIdsParam = searchParams.get('eventIds')
    
    let summary
    if (eventIdsParam) {
      const eventIds = eventIdsParam.split(',').filter(id => id.trim())
      summary = smartMoneyService.getEventSmartMoneySummary(eventIds)
    } else {
      summary = smartMoneyService.getAllSmartMoneySummary()
    }
    
    return NextResponse.json({
      success: true,
      data: summary,
      count: summary.length
    })
  } catch (error) {
    console.error('[API] 获取聪明钱汇总失败:', error)
    return NextResponse.json(
      { success: false, error: '获取聪明钱汇总失败', details: String(error) },
      { status: 500 }
    )
  }
}

/**
 * POST /api/smart-money
 * 手动触发聪明钱同步任务
 */
export async function POST() {
  try {
    const result = await smartMoneyService.syncSmartMoneyPositions()
    
    return NextResponse.json({
      success: true,
      message: '同步完成',
      ...result
    })
  } catch (error) {
    console.error('[API] 聪明钱同步失败:', error)
    return NextResponse.json(
      { success: false, error: '聪明钱同步失败', details: String(error) },
      { status: 500 }
    )
  }
}
