import { NextRequest, NextResponse } from 'next/server'
import { smartMoneyService } from '@/services/smart-money-service'

/**
 * POST /api/events/[id]/sync-smart-money
 * 单场比赛聪明钱采集
 * 
 * Body: { market: string }  // 市场类型，如 "Soccer"
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: eventId } = await params
    const body = await request.json()
    const { market } = body

    if (!market) {
      return NextResponse.json(
        { success: false, error: '缺少 market 参数' },
        { status: 400 }
      )
    }

    console.log(`[API] 单场聪明钱采集: eventId=${eventId}, market=${market}`)

    const result = await smartMoneyService.syncSingleEvent(eventId, market)

    return NextResponse.json({
      success: true,
      message: '采集完成',
      ...result
    })
  } catch (error) {
    console.error('[API] 单场聪明钱采集失败:', error)
    return NextResponse.json(
      { success: false, error: '采集失败', details: String(error) },
      { status: 500 }
    )
  }
}
