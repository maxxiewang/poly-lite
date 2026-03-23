import getDatabase from '../db'

/**
 * 将美东时间(ET)转为 UTC 时间
 * EDT(夏令时 3月第二个周日~11月第一个周日): UTC-4
 * EST(冬令时): UTC-5
 */
function convertETtoUTC(dateStr: string): string {
  if (!dateStr) return dateStr
  // 解析日期字符串 "YYYY-MM-DD HH:mm:ss"
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/)
  if (!match) return dateStr
  const [, yearStr, monthStr, dayStr, hourStr, minStr, secStr] = match
  const year = parseInt(yearStr)
  const month = parseInt(monthStr) // 1-12
  const day = parseInt(dayStr)
  const hour = parseInt(hourStr)
  const min = parseInt(minStr)
  const sec = parseInt(secStr)
  // 计算3月第二个周日
  const mar1 = new Date(Date.UTC(year, 2, 1))
  const marSecondSun = 8 + (7 - mar1.getUTCDay()) % 7
  // 计算11月第一个周日
  const nov1 = new Date(Date.UTC(year, 10, 1))
  const novFirstSun = 1 + (7 - nov1.getUTCDay()) % 7
  // 判断是否在夏令时期间 (month 是 1-12)
  const isDST = (month > 3 && month < 11) ||
    (month === 3 && day >= marSecondSun) ||
    (month === 11 && day < novFirstSun)
  const offsetHours = isDST ? 4 : 5
  // 直接用 UTC 构造，把 ET 时间当作数值加上偏移
  const utcDate = new Date(Date.UTC(year, month - 1, day, hour + offsetHours, min, sec))
  return utcDate.toISOString().replace('T', ' ').substring(0, 19)
}

export interface Event {
  event_id: string
  title: string
  enddate: string | null
  event_date: string | null
  icon: string | null
  tags: string
  volume: number
  sport_type: string | null
  is_sports_game: number
  last_sync_at: string | null
  sync_count: number
  last_updated_at: string | null
  slug: string | null
}

export interface EventFilters {
  minVolume?: number
  startDate?: string
  endDate?: string
  sportType?: string
  limit?: number
}

export class EventRepository {
  /**
   * 获取全部体育比赛（前端做筛选）
   */
  getAllSportsEvents(): Event[] {
    const db = getDatabase()
    const query = `
      SELECT 
        event_id, title, enddate, event_date, icon, tags, volume,
        sport_type, is_sports_game, last_sync_at, sync_count, last_updated_at,
        slug
      FROM events
      WHERE is_sports_game = 1
        AND enddate >= datetime('now', '-1 days')
        AND enddate < datetime('now', '+2 days')
      ORDER BY enddate ASC, volume DESC
    `
    const stmt = db.prepare(query)
    return stmt.all() as Event[]
  }

  /**
   * 获取活跃的体育比赛列表（带筛选条件）
   */
  getActiveSportsEvents(filters: EventFilters = {}): Event[] {
    const {
      minVolume = 10000,
      startDate,
      endDate,
      sportType,
      limit = 200
    } = filters

    const db = getDatabase()

    // 构建查询条件
    const whereClauses: string[] = ['is_sports_game = 1', 'volume >= ?']
    const params: any[] = [minVolume]

    // 默认只查询未来的比赛（enddate > 当前时间）
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19)
    whereClauses.push('enddate > ?')
    params.push(now)

    if (startDate) {
      whereClauses.push('event_date >= ?')
      params.push(startDate)
    }

    if (endDate) {
      whereClauses.push('event_date <= ?')
      params.push(endDate)
    }

    if (sportType) {
      whereClauses.push('sport_type = ?')
      params.push(sportType)
    }

    const whereSQL = whereClauses.join(' AND ')

    const query = `
      SELECT 
        e.event_id, e.title, e.enddate, e.event_date, e.icon, e.tags, e.volume,
        e.sport_type, e.is_sports_game, e.last_sync_at, e.sync_count, e.last_updated_at,
        ei.slug
      FROM events e
      LEFT JOIN event_info ei ON e.event_id = ei.event_id
      WHERE ${whereSQL}
      ORDER BY e.enddate ASC, e.volume DESC
      LIMIT ?
    `

    params.push(limit)

    console.log('[Query] where:', whereSQL, 'params:', params)

    const stmt = db.prepare(query)
    const rows = stmt.all(...params) as Event[]

    console.log(`[Query] result: ${rows.length} rows`)

    return rows
  }

  /**
   * 根据 ID 获取事件
   */
  getEventById(eventId: string): Event | null {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT 
        event_id, title, enddate, icon, tags, volume,
        sport_type, is_sports_game, last_sync_at, sync_count,
        slug
      FROM events
      WHERE event_id = ?
    `)

    const row = stmt.get(eventId) as Event | undefined
    return row || null
  }

  /**
   * 创建或更新事件
   * @param forceUpdateEnddate 是否强制更新 enddate（Gamma API 调用时为 true）
   */
  createOrUpdateEvent(eventData: Partial<Event>, forceUpdateEnddate: boolean = false): boolean {
    try {
      const db = getDatabase()
      const now = new Date().toISOString().replace('T', ' ').substring(0, 19)
      const tags = eventData.tags || ''
      const isSportsGame = tags.includes('Sports') || tags.includes('Games') || tags.includes('Esports') || tags.includes('Tennis') ? 1 : 0
      const sportType = this.parseSportType(tags)
      const enddate = eventData.enddate || null
      const eventDate = enddate && enddate.length >= 10 ? enddate.substring(0, 10) : null
      const slug = eventData.slug || null
      // 先检查是否存在
      const existing = db.prepare('SELECT event_id FROM events WHERE event_id = ?').get(eventData.event_id)
      if (existing) {
        // 已存在：根据 forceUpdateEnddate 决定是否更新 enddate
        if (forceUpdateEnddate && enddate) {
          const updateStmt = db.prepare(`
            UPDATE events SET title = ?, enddate = ?, event_date = ?, icon = ?, tags = ?, volume = ?, 
              sport_type = ?, is_sports_game = ?, last_updated_at = ?, slug = ?
            WHERE event_id = ?
          `)
          updateStmt.run(eventData.title, enddate, eventDate, eventData.icon, tags, eventData.volume || 0, sportType, isSportsGame, now, slug, eventData.event_id)
        } else {
          const updateStmt = db.prepare(`
            UPDATE events SET title = ?, icon = ?, tags = ?, volume = ?, 
              sport_type = ?, is_sports_game = ?, last_updated_at = ?, slug = ?
            WHERE event_id = ?
          `)
          updateStmt.run(eventData.title, eventData.icon, tags, eventData.volume || 0, sportType, isSportsGame, now, slug, eventData.event_id)
        }
      } else {
        // 新记录：插入所有字段
        const insertStmt = db.prepare(`
          INSERT INTO events (event_id, title, enddate, event_date, icon, tags, volume, sport_type, is_sports_game, last_updated_at, slug)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        insertStmt.run(eventData.event_id, eventData.title, enddate, eventDate, eventData.icon, tags, eventData.volume || 0, sportType, isSportsGame, now, slug)
      }
      return true
    } catch (error) {
      console.error('保存事件失败:', error)
      return false
    }
  }

  /**
   * 批量创建事件
   * @param forceUpdateEnddate 是否强制更新 enddate
   */
  batchCreateEvents(events: Partial<Event>[], forceUpdateEnddate: boolean = false): number {
    let savedCount = 0
    for (const event of events) {
      if (this.createOrUpdateEvent(event, forceUpdateEnddate)) {
        savedCount++
      }
    }
    return savedCount
  }

  /**
   * 更新同步时间
   */
  updateSyncTime(eventId: string): void {
    const db = getDatabase()
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19)

    const stmt = db.prepare(`
      UPDATE events
      SET last_sync_at = ?,
          sync_count = sync_count + 1
      WHERE event_id = ?
    `)

    stmt.run(now, eventId)
  }

  /**
   * 从 tags 解析运动类型
   */
  private parseSportType(tags: string): string | null {
    if (!tags) return null

    const tagsLower = tags.toLowerCase()

    // 传统体育
    if (tagsLower.includes('basketball') || tagsLower.includes('nba')) {
      return 'Basketball'
    } else if (tagsLower.includes('soccer')) {
      return 'Soccer'
    } else if (tagsLower.includes('tennis')) {
      return 'Tennis'
    } else if (tagsLower.includes('hockey') || tagsLower.includes('nhl')) {
      return 'Hockey'
    } else if (tagsLower.includes('baseball') || tagsLower.includes('mlb')) {
      return 'Baseball'
    } else if (tagsLower.includes('football') || tagsLower.includes('nfl')) {
      return 'Football'
    } else if (tagsLower.includes('cfb')) {
      return 'CFB'
    } else if (tagsLower.includes('ncaa')) {
      return 'NCAA'
    }
    // 格斗类
    else if (tagsLower.includes('ufc')) {
      return 'UFC'
    } else if (tagsLower.includes('boxing')) {
      return 'Boxing'
    }
    // 电竞
    else if (
      tagsLower.includes('esports') ||
      tagsLower.includes('dota') ||
      tagsLower.includes('counter strike') ||
      tagsLower.includes('cs2')
    ) {
      return 'Esports'
    }
    // 其他
    else if (tagsLower.includes('crypto')) {
      return 'Crypto'
    }

    return null
  }

  /**
   * 更新事件时间（用于修正 Esports 比赛时间）
   */
  updateEventTime(eventId: string, enddate: string): boolean {
    try {
      const db = getDatabase()
      const eventDate = enddate.length >= 10 ? enddate.substring(0, 10) : null
      const stmt = db.prepare(`
        UPDATE events SET enddate = ?, event_date = ? WHERE event_id = ?
      `)
      stmt.run(enddate, eventDate, eventId)
      return true
    } catch (error) {
      console.error(`更新事件时间失败 ${eventId}:`, error)
      return false
    }
  }

  /**
   * 获取事件统计
   */
  getEventsStats() {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT 
        COUNT(*) as total_events,
        SUM(CASE WHEN is_sports_game = 1 THEN 1 ELSE 0 END) as sports_events,
        SUM(CASE WHEN volume > 10000 THEN 1 ELSE 0 END) as high_volume_events,
        SUM(volume) as total_volume,
        AVG(volume) as avg_volume
      FROM events
    `)

    return stmt.get()
  }

  /**
   * 获取时间窗口内的体育比赛
   * @param markets 联赛列表，如 ['NBA', 'NFL']
   * @param hoursRange 时间范围（小时），默认前后12小时
   */
  getEventsByTimeWindow(markets: string[], hoursRange: number = 12): Event[] {
    if (markets.length === 0) return []

    const db = getDatabase()
    const now = new Date()
    const startTime = new Date(now.getTime() - hoursRange * 60 * 60 * 1000).toISOString().replace('T', ' ').substring(0, 19)
    const endTime = new Date(now.getTime() + hoursRange * 60 * 60 * 1000).toISOString().replace('T', ' ').substring(0, 19)

    const query = `
      SELECT 
        e.event_id, e.title, e.enddate, e.event_date, e.icon, e.tags, e.volume,
        e.sport_type, e.is_sports_game, e.last_sync_at, e.sync_count, e.last_updated_at,
        ei.slug
      FROM events e
      LEFT JOIN event_info ei ON e.event_id = ei.event_id
      WHERE e.is_sports_game = 1
        AND e.enddate >= ?
        AND e.enddate <= ?
      ORDER BY e.enddate ASC
    `
    const stmt = db.prepare(query)
    const allEvents = stmt.all(startTime, endTime) as Event[]

    // 在应用层按 markets 筛选（因为 tags 是字符串，需要解析）
    const { identifyMarket } = require('@/config/markets')
    return allEvents.filter(event => {
      const eventMarket = identifyMarket(event.tags || '')
      return markets.includes(eventMarket)
    })
  }
}

// 导出单例
export const eventRepository = new EventRepository()
