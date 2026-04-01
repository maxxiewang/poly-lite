import { NextResponse } from 'next/server'
import { scanOfficialLeaderboard } from '@/services/official-leaderboard-service'
import { scanWeatherLeaderboard } from '@/services/weather-user-collector'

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

  console.log(`[API-SCAN] 收到扫描请求: category=${category}, timePeriod=${timePeriod}`)

  if (!timePeriod) {
    console.error('[API-SCAN] 错误: 缺少 timePeriod 参数')
    return NextResponse.json({ error: '缺少 timePeriod 参数' }, { status: 400 })
  }

  if (!category) {
    console.error('[API-SCAN] 错误: 缺少 category 参数')
    return NextResponse.json({ error: '缺少 category 参数' }, { status: 400 })
  }

  const startTime = Date.now()

  try {
    let result

    if (category === 'weather') {
      console.log(`[API-SCAN] 调用 Weather 扫描逻辑...`)
      // Weather 使用独立的扫描逻辑
      result = await scanWeatherLeaderboard(timePeriod)
    } else {
      console.log(`[API-SCAN] 调用 Sports 扫描逻辑: ${category}`)
      // Sports 使用原来的逻辑
      result = await scanOfficialLeaderboard(timePeriod, category)
    }

    const duration = Date.now() - startTime
    console.log(`[API-SCAN] 扫描完成: 耗时 ${duration}ms, 成功 ${result.success}, 跳过 ${result.skipped}, 失败 ${result.error}`)

    return NextResponse.json({
      timePeriod,
      category,
      total: result.total,
      success: result.success,
      skipped: result.skipped,
      error: result.error,
    })
  } catch (error) {
    const duration = Date.now() - startTime
    console.error(`[API-SCAN] 扫描异常: 耗时 ${duration}ms, error=${error instanceof Error ? error.message : String(error)}`)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '扫描失败' },
      { status: 500 }
    )
  }
}
