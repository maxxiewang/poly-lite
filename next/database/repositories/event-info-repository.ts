/**
 * EventInfo Repository
 * 管理 event_info 表（事件信息缓存）
 */

import getDatabase from '../db'
import type { GammaEvent } from '@/services/polymarket-gamma'

export interface EventInfo {
  event_id: string
  title: string
  slug: string          // 事件 slug（用于构建 URL）
  end_date: string      // 市场关闭时间
  start_date: string    // Event 创建时间
  start_time?: string   // 比赛开始时间（Esports 用这个）
  tags: string
  volume: number
  icon?: string
  created_at: string    // 本地缓存时间
  updated_at: string    // 本地更新时间
}

export class EventInfoRepository {
  /**
   * 根据 event_id 获取事件信息
   */
  getById(eventId: string): EventInfo | null {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT * FROM event_info
      WHERE event_id = ?
    `)

    const result = stmt.get(eventId) as EventInfo | undefined
    return result || null
  }

  /**
   * 批量获取事件信息
   * 
   * @param eventIds 事件 ID 列表
   * @returns Map<event_id, EventInfo>
   */
  batchGetByIds(eventIds: string[]): Map<string, EventInfo> {
    const results = new Map<string, EventInfo>()

    if (eventIds.length === 0) {
      return results
    }

    const db = getDatabase()

    // 使用 IN 查询
    const placeholders = eventIds.map(() => '?').join(',')
    const stmt = db.prepare(`
      SELECT * FROM event_info
      WHERE event_id IN (${placeholders})
    `)

    const rows = stmt.all(...eventIds) as EventInfo[]

    rows.forEach(row => {
      results.set(row.event_id, row)
    })

    return results
  }

  /**
   * 保存单个事件信息
   */
  save(event: GammaEvent): EventInfo {
    const db = getDatabase()
    const now = new Date().toISOString()

    // 提取 tags
    const tags = event.tags?.map(t => t.label).join('; ') || ''

    const stmt = db.prepare(`
      INSERT INTO event_info 
      (event_id, title, slug, end_date, start_date, start_time, tags, volume, icon, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id) DO UPDATE SET
        title = excluded.title,
        slug = excluded.slug,
        end_date = excluded.end_date,
        start_date = excluded.start_date,
        start_time = excluded.start_time,
        tags = excluded.tags,
        volume = excluded.volume,
        icon = excluded.icon,
        updated_at = excluded.updated_at
    `)

    stmt.run(
      event.id,
      event.title,
      event.slug || '',
      event.endDate,
      event.startDate,
      event.startTime || null,
      tags,
      event.volume,
      event.icon || null,
      now,
      now
    )

    return {
      event_id: event.id,
      title: event.title,
      slug: event.slug || '',
      end_date: event.endDate,
      start_date: event.startDate,
      start_time: event.startTime,
      tags,
      volume: event.volume,
      icon: event.icon,
      created_at: now,
      updated_at: now
    }
  }

  /**
   * 批量保存事件信息
   */
  batchSave(events: GammaEvent[]): number {
    if (events.length === 0) {
      return 0
    }

    const db = getDatabase()
    const now = new Date().toISOString()

    let savedCount = 0

    const saveAll = db.transaction(() => {
      const stmt = db.prepare(`
        INSERT INTO event_info 
        (event_id, title, slug, end_date, start_date, start_time, tags, volume, icon, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(event_id) DO UPDATE SET
          title = excluded.title,
          slug = excluded.slug,
          end_date = excluded.end_date,
          start_date = excluded.start_date,
          start_time = excluded.start_time,
          tags = excluded.tags,
          volume = excluded.volume,
          icon = excluded.icon,
          updated_at = excluded.updated_at
      `)

      for (const event of events) {
        try {
          const tags = event.tags?.map(t => t.label).join('; ') || ''

          stmt.run(
            event.id,
            event.title,
            event.slug || '',
            event.endDate,
            event.startDate,
            event.startTime || null,
            tags,
            event.volume,
            event.icon || null,
            now,
            now
          )
          savedCount++
        } catch (error) {
          console.error(`保存事件 ${event.id} 失败:`, error)
        }
      }
    })

    saveAll()
    return savedCount
  }

  /**
   * 删除过期的事件信息（可选，一般不需要）
   */
  deleteOlderThan(days: number): number {
    const db = getDatabase()

    const stmt = db.prepare(`
      DELETE FROM event_info
      WHERE datetime(created_at) < datetime('now', '-' || ? || ' days')
    `)

    const result = stmt.run(days)
    return result.changes
  }

  /**
   * 获取缓存统计
   */
  getStats() {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT 
        COUNT(*) as total,
        COUNT(CASE WHEN datetime(end_date) > datetime('now') THEN 1 END) as future,
        COUNT(CASE WHEN datetime(end_date) <= datetime('now') THEN 1 END) as past
      FROM event_info
    `)

    return stmt.get() as { total: number; future: number; past: number }
  }

}

// 导出单例
export const eventInfoRepository = new EventInfoRepository()
