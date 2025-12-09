import { NextRequest, NextResponse } from 'next/server'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'

/**
 * GET /api/profiles/arbitrage
 * 获取套利账号列表
 * 
 * 查询参数：
 * - minLevel: 最低套利等级（LOW, MEDIUM, HIGH, EXTREME）
 * - limit: 返回数量（默认 100）
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams

    const minLevel = searchParams.get('minLevel') || 'LOW'
    const limit = parseInt(searchParams.get('limit') || '100')

    // 获取所有画像
    const allProfiles = userSportsProfileRepository.getAllSportsProfiles({
      limit: 1000 // 先获取所有
    })

    // 过滤套利账号
    const levelPriority: Record<string, number> = {
      'EXTREME': 4,
      'HIGH': 3,
      'MEDIUM': 2,
      'LOW': 1,
      'NORMAL': 0
    }

    const minPriority = levelPriority[minLevel] || 1

    const arbitrageProfiles = allProfiles
      .filter(p => (levelPriority[p.arbitrage_level] || 0) >= minPriority)
      .sort((a, b) => b.arbitrage_score - a.arbitrage_score)
      .slice(0, limit)

    return NextResponse.json({
      success: true,
      total: arbitrageProfiles.length,
      profiles: arbitrageProfiles.map(p => ({
        trader_id: p.trader_id,
        trader_name: p.trader_name,
        arbitrage_level: p.arbitrage_level,
        arbitrage_score: p.arbitrage_score,
        arbitrage_reason: p.arbitrage_reason,
        active_positions: p.active_positions,
        total_sports_positions: p.total_sports_positions,
        recent_30_invested: p.recent_30_invested,
        recent_30_gain: p.recent_30_gain,
        last_updated_at: p.last_updated_at
      }))
    })
  } catch (error) {
    console.error('获取套利账号列表失败:', error)
    return NextResponse.json(
      { error: '查询失败', details: String(error) },
      { status: 500 }
    )
  }
}
