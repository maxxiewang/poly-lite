import { NextRequest, NextResponse } from 'next/server'
import { userWeatherProfileRepository } from '@/database/repositories/user-weather-profile-repository'

export const dynamic = 'force-dynamic'

/**
 * GET /api/weather-profiles
 * 查询天气聪明钱画像列表
 * 
 * 查询参数：
 * - minScore: 最低分数（默认 0）
 * - minWinRate: 最低胜率（默认 0）
 * - minProfitFactor: 最低盈亏比（默认 0）
 * - minConcentration: 最低专精度（默认 0）
 * - level: 画像等级（ELITE/SHARP/SKILLED/NOISE）
 * - orderBy: 排序字段（smart_score, total_roi, total_win_rate, profit_factor, weather_concentration）
 * - limit: 返回数量（默认 100）
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams

    const minScore = parseFloat(searchParams.get('minScore') || '0')
    const minWinRate = parseFloat(searchParams.get('minWinRate') || '0')
    const minProfitFactor = parseFloat(searchParams.get('minProfitFactor') || '0')
    const minConcentration = parseFloat(searchParams.get('minConcentration') || '0')
    const level = searchParams.get('level') || undefined
    const orderBy = searchParams.get('orderBy') || 'smart_score'
    const limit = parseInt(searchParams.get('limit') || '100')

    const profiles = userWeatherProfileRepository.getAllWeatherProfiles({
      minScore,
      minWinRate,
      minProfitFactor,
      minConcentration,
      level,
      orderBy,
      limit
    })

    return NextResponse.json({
      total: profiles.length,
      profiles
    })
  } catch (error) {
    console.error('查询天气聪明钱画像失败:', error)
    return NextResponse.json(
      { error: '查询失败', details: String(error) },
      { status: 500 }
    )
  }
}
