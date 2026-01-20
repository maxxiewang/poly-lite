/**
 * Event Time Enricher
 * 负责为持仓数据补充 event_time 字段
 * 
 * 三个通道：
 * 1. 解析 title（正则匹配）
 * 2. 查询缓存（event_info 表）
 * 3. 调用 API（Gamma API）
 */

import { polymarketGamma } from './polymarket-gamma'
import { eventInfoRepository } from '@/database/repositories/event-info-repository'

export interface PositionWithEventTime {
  trader_id: string
  event_id?: string
  event_title?: string
  question?: string
  tags?: string
  invested_usd: number
  overall_gain_usd: number
  current_value?: number
  event_time?: string  // ✅ 补充的字段
  created_at?: string
  updated_at?: string
}

interface EnrichStats {
  total: number
  fromTitle: number
  fromCache: number
  fromAPI: number
  failed: number
}

export class EventTimeEnricher {
  /**
   * 补充持仓的 event_time 字段
   * 优先级：event_info 缓存 > Gamma API > title 解析
   */
  async enrichPositions(
    positions: PositionWithEventTime[]
  ): Promise<PositionWithEventTime[]> {
    const stats: EnrichStats = {
      total: positions.length,
      fromTitle: 0,
      fromCache: 0,
      fromAPI: 0,
      failed: 0
    }
    // 通道1：查询 event_info 缓存（优先，有精确时间）
    const withEventId = positions.filter(p => p.event_id)
    if (withEventId.length > 0) {
      const eventIds = withEventId.map(p => p.event_id!)
      const cached = eventInfoRepository.batchGetByIds(eventIds)
      withEventId.forEach(pos => {
        const info = cached.get(pos.event_id!)
        if (info?.end_date) {
          pos.event_time = info.end_date
          stats.fromCache++
        }
      })
    }
    // 通道2：调用 Gamma API（缓存没有的）
    const needAPI = positions.filter(p => !p.event_time && p.event_id)
    if (needAPI.length > 0) {
      const eventIds = needAPI.map(p => p.event_id!)
      const events = await polymarketGamma.batchGetEvents(eventIds, 5)
      if (events.size > 0) {
        eventInfoRepository.batchSave(Array.from(events.values()))
      }
      needAPI.forEach(pos => {
        const event = events.get(pos.event_id!)
        if (event?.endDate) {
          pos.event_time = event.endDate
          stats.fromAPI++
        }
      })
    }
    // 通道3：从 title 解析（最后回退，只有日期）
    positions.filter(p => !p.event_time).forEach(pos => {
      const parsed = this.parseEventTimeFromTitle(pos.event_title)
      if (parsed) {
        pos.event_time = parsed
        stats.fromTitle++
      }
    })
    stats.failed = positions.filter(p => !p.event_time).length
    if (stats.failed > 0) {
      console.log(`    [time] c=${stats.fromCache} a=${stats.fromAPI} t=${stats.fromTitle} f=${stats.failed}`)
    }
    return positions
  }

  /**
   * 从 title 解析 event_time
   * 
   * 支持格式：
   * - "Clippers vs. 76ers (2025-11-18)"
   * - "NFL Game (2025-12-25)"
   * - "Match on 2025-11-18"
   */
  private parseEventTimeFromTitle(title?: string): string | null {
    if (!title) return null

    // 匹配 (YYYY-MM-DD) 格式
    const match1 = title.match(/\((\d{4}-\d{2}-\d{2})\)/)
    if (match1) return match1[1]

    // 匹配 YYYY-MM-DD 格式（不在括号中）
    const match2 = title.match(/(\d{4}-\d{2}-\d{2})/)
    if (match2) return match2[1]

    return null
  }

  /**
   * 获取缓存统计（用于调试）
   */
  getCacheStats() {
    return eventInfoRepository.getStats()
  }
}

// 导出单例
export const eventTimeEnricher = new EventTimeEnricher()
