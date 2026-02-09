import { NextRequest, NextResponse } from 'next/server'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'

export const dynamic = 'force-dynamic'

/**
 * GET /api/profiles
 * 查询用户 Sports 画像列表
 * 
 * 查询参数：
 * - market: 市场筛选（NFL, NBA, MLB, etc.）
 * - minScore: 最低分数（默认 0）
 * - minPf: 最低PF（默认 0）
 * - minWinRate: 最低胜率（默认 0）
 * - minGain: 最低盈亏（默认 0）
 * - level: 画像等级
 * - orderBy: 排序字段（smart_score, market_gain, market_win_rate, market_invested）
 * - limit: 返回数量（默认 50）
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams

    const market = searchParams.get('market') || undefined
    const minScore = parseFloat(searchParams.get('minScore') || '0')
    const minPf = parseFloat(searchParams.get('minPf') || '0')
    const minWinRate = parseFloat(searchParams.get('minWinRate') || '0')
    const minGain = parseFloat(searchParams.get('minGain') || '0')
    const level = searchParams.get('level') || undefined
    const orderBy = searchParams.get('orderBy') || 'smart_score'
    const limit = parseInt(searchParams.get('limit') || '50')

    const profiles = userSportsProfileRepository.getAllSportsProfiles({
      market,
      minScore,
      minPf,
      minWinRate,
      minGain,
      level,
      orderBy,
      limit
    })

    return NextResponse.json({
      total: profiles.length,
      profiles
    })
  } catch (error) {
    console.error('查询用户 Sports 画像失败:', error)
    return NextResponse.json(
      { error: '查询失败', details: String(error) },
      { status: 500 }
    )
  }
}
