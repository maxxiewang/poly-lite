import { NextRequest, NextResponse } from 'next/server'
import { userWeatherProfileRepository } from '@/database/repositories/user-weather-profile-repository'

export const dynamic = 'force-dynamic'

/**
 * GET /api/weather-profiles/[id]
 * 获取单个天气聪明钱画像详情
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const traderId = params.id

    const profile = userWeatherProfileRepository.getWeatherProfile(traderId)

    if (!profile) {
      return NextResponse.json(
        { error: '用户画像不存在' },
        { status: 404 }
      )
    }

    return NextResponse.json({ profile })
  } catch (error) {
    console.error('获取天气聪明钱画像详情失败:', error)
    return NextResponse.json(
      { error: '获取失败', details: String(error) },
      { status: 500 }
    )
  }
}
