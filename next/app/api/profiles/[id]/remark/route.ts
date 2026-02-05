import { NextRequest, NextResponse } from 'next/server'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'

// 更新用户在某市场的备注
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: traderId } = await params
  try {
    const { market, remark } = await request.json()
    if (!market) {
      return NextResponse.json({ error: '缺少 market 参数' }, { status: 400 })
    }
    const success = userSportsProfileRepository.updateRemark(traderId, market, remark || '')
    if (!success) {
      return NextResponse.json({ error: '更新失败，用户画像不存在' }, { status: 404 })
    }
    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('[API:Remark] Error:', error.message)
    return NextResponse.json({ error: error.message || '更新失败' }, { status: 500 })
  }
}
