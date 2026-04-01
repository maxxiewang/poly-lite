import { NextRequest, NextResponse } from 'next/server'
import { userWeatherProfileRepository } from '@/database/repositories/user-weather-profile-repository'

export const dynamic = 'force-dynamic'

/**
 * GET /api/weather-profiles
 * 查询天气聪明钱画像列表
 *
 * 查询参数：
 * - limit: 返回数量（默认 200）
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const limit = parseInt(searchParams.get('limit') || '200')

    const profiles = userWeatherProfileRepository.getAllWeatherProfiles(limit)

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
