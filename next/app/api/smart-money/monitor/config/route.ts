import { NextRequest, NextResponse } from 'next/server'
import { monitorConfigRepository } from '@/database/repositories/monitor-config-repository'

export const dynamic = 'force-dynamic'

/**
 * GET /api/smart-money/monitor/config
 * 获取监控配置
 */
export async function GET() {
  try {
    const configs = monitorConfigRepository.getAll()
    return NextResponse.json({
      success: true,
      configs
    })
  } catch (error) {
    console.error('[API] 获取监控配置失败:', error)
    return NextResponse.json(
      { success: false, error: '获取监控配置失败' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/smart-money/monitor/config
 * 更新监控配置
 * Body: { configs: [{ market: 'NBA', enabled: true, minScore: 65 }, ...] }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { configs } = body

    if (!Array.isArray(configs)) {
      return NextResponse.json(
        { success: false, error: 'configs 必须是数组' },
        { status: 400 }
      )
    }

    // 转换并保存
    const dbConfigs = configs.map((c: { market: string; enabled: boolean; minScore: number }) => ({
      market: c.market,
      enabled: c.enabled ? 1 : 0,
      min_score: c.minScore || 65
    }))

    monitorConfigRepository.batchUpsert(dbConfigs)

    return NextResponse.json({
      success: true,
      message: '配置已更新',
      count: dbConfigs.length
    })
  } catch (error) {
    console.error('[API] 更新监控配置失败:', error)
    return NextResponse.json(
      { success: false, error: '更新监控配置失败' },
      { status: 500 }
    )
  }
}
