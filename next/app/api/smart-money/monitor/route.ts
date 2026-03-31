import { NextRequest, NextResponse } from 'next/server'
import { eventRepository } from '@/database/repositories/event-repository'
import { smartMoneyPositionRepository } from '@/database/repositories/smart-money-position-repository'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'

export const dynamic = 'force-dynamic'

/**
 * GET /api/smart-money/monitor
 * 获取监控数据：时间窗口内的比赛及其聪明钱持仓
 * Query: markets=NBA,NFL (逗号分隔)
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const marketsParam = searchParams.get('markets')

    if (!marketsParam) {
      return NextResponse.json({
        success: true,
        events: [],
        positions: [],
        message: '未指定联赛'
      })
    }

    const markets = marketsParam.split(',').filter(m => m.trim())
    if (markets.length === 0) {
      return NextResponse.json({
        success: true,
        events: [],
        positions: [],
        message: '未指定联赛'
      })
    }

    // Step 1: 获取时间窗口内的比赛（前后24小时）
    const events = eventRepository.getEventsByTimeWindow(markets, 24)
    if (events.length === 0) {
      return NextResponse.json({
        success: true,
        events: [],
        positions: [],
        message: '无比赛'
      })
    }

    // Step 2: 获取这些比赛的聪明钱持仓
    const eventIds = events.map(e => e.event_id)
    const positions = smartMoneyPositionRepository.getByEventIds(eventIds)

    // Step 3: 计算变化标记
    const now = Date.now()
    const positionsWithChanges = positions.map(pos => {
      let changeType: 'new' | 'increase' | 'decrease' | null = null
      // 新入场：first_seen_at 在最近 10 分钟内
      if (pos.first_seen_at) {
        const firstSeenTime = new Date(pos.first_seen_at).getTime()
        if (now - firstSeenTime < 10 * 60 * 1000) {
          changeType = 'new'
        }
      }
      // 加仓/减仓：解析 size_history
      if (!changeType && pos.size_history) {
        const sizes = pos.size_history.split(';').map(s => parseInt(s)).filter(s => !isNaN(s))
        if (sizes.length >= 2) {
          const last = sizes[sizes.length - 1]
          const prev = sizes[sizes.length - 2]
          if (last > prev) changeType = 'increase'
          else if (last < prev) changeType = 'decrease'
        }
      }
      return { ...pos, changeType }
    })

    // Step 4: 获取 remark 和 median_invested（用于计算 confidence_ratio）
    const remarkMap = new Map<string, string>()
    const medianMap = new Map<string, number>()
    const uniqueTraders = Array.from(new Set(positions.map(p => p.trader_id)))
    for (const traderId of uniqueTraders) {
      const pos = positions.find(p => p.trader_id === traderId)
      if (pos?.market_type) {
        const profile = userSportsProfileRepository.getSportsProfile(traderId, pos.market_type)
        if (profile?.remark) {
          remarkMap.set(traderId, profile.remark)
        }
        if (profile?.median_invested && profile.median_invested > 0) {
          medianMap.set(traderId, profile.median_invested)
        }
      }
    }

    // 添加 remark 和 confidence_ratio 到 positions
    const finalPositions = positionsWithChanges.map(pos => {
      const median = medianMap.get(pos.trader_id)
      // 通过 size_history 判断仓位变化
      // 10%以内用 initial_value；超过10%但 current_value>=10 用 current_value；否则用 initial_value 保底
      let effectiveValue = pos.initial_value || 0
      if (pos.size_history && pos.size_history.includes(';')) {
        const sizes = pos.size_history.split(';').map(Number).filter(s => !isNaN(s))
        if (sizes.length >= 2) {
          const initialSize = sizes[0]
          const currentSize = sizes[sizes.length - 1]
          if (initialSize > 0) {
            const changeRatio = Math.abs(currentSize - initialSize) / initialSize
            // 仓位变化超过 10% 且未归零，用 current_value；否则用 initial_value 保底
            if (changeRatio > 0.1 && (pos.current_value || 0) >= 10) {
              effectiveValue = pos.current_value || 0
            }
          }
        }
      }
      const confidenceRatio = median && median > 0 && effectiveValue > 0 ? effectiveValue / median : null
      return {
        ...pos,
        remark: remarkMap.get(pos.trader_id) || null,
        confidence_ratio: confidenceRatio ? Math.round(confidenceRatio * 10) / 10 : null
      }
    })

    return NextResponse.json({
      success: true,
      events: events.map(e => ({
        event_id: e.event_id,
        title: e.title,
        enddate: e.enddate,
        tags: e.tags,
        slug: e.slug,
        volume: e.volume,
        icon: e.icon
      })),
      positions: finalPositions,
      count: {
        events: events.length,
        positions: finalPositions.length,
        traders: uniqueTraders.length
      }
    })
  } catch (error) {
    console.error('[API] 获取监控数据失败:', error)
    return NextResponse.json(
      { success: false, error: '获取监控数据失败', details: String(error) },
      { status: 500 }
    )
  }
}
