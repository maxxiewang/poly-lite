import { NextRequest, NextResponse } from 'next/server'
import { smartMoneyService } from '@/services/smart-money-service'

/**
 * POST /api/events/[id]/sync-smart-money
 * 按市场批量采集聪明钱持仓（该市场所有即将开赛/进行中的比赛）
 * 
 * Body: { market: string }  // 市场类型，如 "Soccer"
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await params // eventId 不再使用，但保留路由结构
    const body = await request.json()
    const { market } = body

    if (!market) {
      return NextResponse.json(
        { success: false, error: '缺少 market 参数' },
        { status: 400 }
      )
    }

    console.log(`[API] 批量聪明钱采集: market=${market}`)

    const result = await smartMoneyService.syncMarketEvents(market)

    return NextResponse.json({
      success: true,
      message: '采集完成',
      ...result
    })
  } catch (error) {
    console.error('[API] 批量聪明钱采集失败:', error)
    return NextResponse.json(
      { success: false, error: '采集失败', details: String(error) },
      { status: 500 }
    )
  }
}
