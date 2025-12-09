import { NextRequest, NextResponse } from 'next/server'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'

/**
 * GET /api/profiles/[id]
 * 查询单个用户的 Sports 画像详情
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const traderId = params.id

    // 获取用户在所有市场的 Sports 画像
    const profiles = userSportsProfileRepository.getAllMarketsForTrader(traderId)

    if (profiles.length === 0) {
      return NextResponse.json(
        { error: '用户 Sports 画像不存在' },
        { status: 404 }
      )
    }

    // 获取用户的 Sports 历史持仓（全量，按时间倒序）
    const positions = userSportsProfileRepository.getSportsPositions(traderId)

    return NextResponse.json({
      profiles,  // 所有市场的画像数组
      top_profile: profiles[0],  // 最高分市场
      positions,
      positions_count: positions.length
    })
  } catch (error) {
    console.error('查询用户画像失败:', error)
    return NextResponse.json(
      { error: '查询失败', details: String(error) },
      { status: 500 }
    )
  }
}
