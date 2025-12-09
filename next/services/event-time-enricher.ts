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
   * 
   * @param positions 原始持仓数据
   * @returns 补充了 event_time 的持仓数据
   */
  async enrichPositions(
    positions: PositionWithEventTime[]
  ): Promise<PositionWithEventTime[]> {
    console.log(`\n📝 开始补充 ${positions.length} 条持仓的 event_time`)
    
    const stats: EnrichStats = {
      total: positions.length,
      fromTitle: 0,
      fromCache: 0,
      fromAPI: 0,
      failed: 0
    }
    
    // 通道1：解析 title
    console.log(`\n🔍 通道1：解析 title`)
    positions.forEach(pos => {
      const parsed = this.parseEventTimeFromTitle(pos.event_title)
      if (parsed) {
        pos.event_time = parsed
        stats.fromTitle++
      }
    })
    console.log(`  ├─ 成功: ${stats.fromTitle}/${positions.length}`)
    
    // 通道2：查询缓存
    const needCache = positions.filter(p => !p.event_time && p.event_id)
    if (needCache.length > 0) {
      console.log(`\n💾 通道2：查询缓存`)
      const eventIds = needCache.map(p => p.event_id!)
      const cached = eventInfoRepository.batchGetByIds(eventIds)
      
      needCache.forEach(pos => {
        const info = cached.get(pos.event_id!)
        if (info) {
          pos.event_time = info.end_date
          stats.fromCache++
        }
      })
      console.log(`  ├─ 命中: ${stats.fromCache}/${needCache.length}`)
    }
    
    // 通道3：调用 API
    const needAPI = positions.filter(p => !p.event_time && p.event_id)
    if (needAPI.length > 0) {
      console.log(`\n🌐 通道3：调用 Gamma API`)
      console.log(`  ├─ 需要获取 ${needAPI.length} 个事件`)
      
      const eventIds = needAPI.map(p => p.event_id!)
      
      // 批量获取（并发5）
      const events = await polymarketGamma.batchGetEvents(eventIds, 5)
      
      // 保存到 event_info 表（缓存）
      if (events.size > 0) {
        const savedCount = eventInfoRepository.batchSave(Array.from(events.values()))
        console.log(`  ├─ 缓存了 ${savedCount} 个事件到 event_info 表`)
      }
      
      // 补充 event_time
      needAPI.forEach(pos => {
        const event = events.get(pos.event_id!)
        if (event) {
          pos.event_time = event.endDate
          stats.fromAPI++
        } else {
          stats.failed++
        }
      })
      console.log(`  ├─ 成功: ${stats.fromAPI}/${needAPI.length}`)
    }
    
    // 统计失败的
    stats.failed = positions.filter(p => !p.event_time).length
    
    // 打印总结
    console.log(`\n✅ 补充完成:`)
    console.log(`  ├─ 总数: ${stats.total}`)
    console.log(`  ├─ 从 title 解析: ${stats.fromTitle} (${(stats.fromTitle / stats.total * 100).toFixed(1)}%)`)
    console.log(`  ├─ 从缓存获取: ${stats.fromCache} (${(stats.fromCache / stats.total * 100).toFixed(1)}%)`)
    console.log(`  ├─ 从 API 获取: ${stats.fromAPI} (${(stats.fromAPI / stats.total * 100).toFixed(1)}%)`)
    console.log(`  └─ 失败: ${stats.failed} (${(stats.failed / stats.total * 100).toFixed(1)}%)`)
    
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
