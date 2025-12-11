import { NextRequest, NextResponse } from 'next/server'
import { collectAndCalculateSmartScore } from '@/services/user-collector'

/**
 * POST /api/profiles/collect?traderId=xxx
 * 采集单个用户的画像数据（不走缓存，直接从 API 获取最新数据）
 */
export async function POST(request: NextRequest) {
  try {
    const traderId = request.nextUrl.searchParams.get('traderId')
    if (!traderId) {
      return NextResponse.json({ error: '缺少 traderId 参数' }, { status: 400 })
    }
    const result = await collectAndCalculateSmartScore(traderId)
    if (result.status === 'failed') {
      console.log(`[Collect] ${traderId.slice(0, 10)}... ERR ${result.message}`)
      return NextResponse.json({ error: result.message }, { status: 404 })
    }
    console.log(`[Collect] ${traderId.slice(0, 10)}... OK ${result.top_market}(${result.smart_score})`)
    return NextResponse.json({
      message: result.status === 'skipped' ? result.message : '采集成功',
      ...result
    })
  } catch (error) {
    console.error('采集用户画像失败:', error)
    return NextResponse.json(
      { error: '采集失败', details: String(error) },
      { status: 500 }
    )
  }
}
