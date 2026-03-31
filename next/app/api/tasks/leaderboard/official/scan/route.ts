import { NextResponse } from 'next/server'
import { scanOfficialLeaderboard } from '@/services/official-leaderboard-service'

interface ScanResult {
  trader_id: string
  trader_name: string
  status: 'success' | 'skipped' | 'error'
  message: string
  smart_score?: number
  smart_level?: string
}

// POST: 扫描官方排行榜用户并采集画像
export async function POST(request: Request) {
  const { timePeriod, category, limit } = await request.json()

  if (!timePeriod) {
    return NextResponse.json({ error: '缺少 timePeriod 参数' }, { status: 400 })
  }

  if (!category) {
    return NextResponse.json({ error: '缺少 category 参数' }, { status: 400 })
  }

  try {
    const result = await scanOfficialLeaderboard(timePeriod, category)

    return NextResponse.json({
      timePeriod,
      category,
      total: result.total,
      success: result.success,
      skipped: result.skipped,
      error: result.error,
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '扫描失败' },
      { status: 500 }
    )
  }
}
