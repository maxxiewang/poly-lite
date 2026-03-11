import getDatabase from '../db'

export interface UserProfile {
  trader_id: string
  trader_name?: string
  active_positions?: number
  total_positions?: number
  event_ct?: number
  total_current_value?: number
  win_amount?: number
  loss_amount?: number
  overall_gain?: number
  win_count?: number
  win_rate?: number
  rank?: number
  tag?: string
  tags?: string
  arbitrage_level?: string
  arbitrage_score?: number
  arbitrage_reason?: string
  sports_pnl?: number
  overall_pnl?: number
  last_event_time?: string | null
  wallet_created_at?: string | null
  closed_positions_count?: number

  created_at?: string
  last_updated_at?: string
}

export interface UserPosition {
  trader_id: string
  event_id: string
  event_title?: string
  question?: string
  tags?: string
  current_shares?: number
  current_value?: number
  invested_usd: number
  unrealized_gain_usd?: number
  realized_gain_usd?: number
  overall_gain_usd: number
  created_at?: string
  updated_at?: string
}

export class UserProfileRepository {
  // 缓存过期时间（48小时）
  private readonly CACHE_EXPIRE_MS = 48 * 60 * 60 * 1000

  /**
   * 获取用户画像
   */
  getUserProfile(traderId: string): UserProfile | null {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT * FROM user_profiles
      WHERE trader_id = ?
    `)

    const profile = stmt.get(traderId) as UserProfile | undefined
    return profile || null
  }

  /**
   * 检查用户画像是否过期
   */
  isProfileExpired(profile: UserProfile | null): boolean {
    if (!profile || !profile.last_updated_at) {
      return true  // 不存在或没有更新时间，视为过期
    }

    const lastUpdate = new Date(profile.last_updated_at).getTime()
    const now = Date.now()
    return (now - lastUpdate) >= this.CACHE_EXPIRE_MS
  }

  /**
   * 获取缓存剩余时间（小时）
   */
  getCacheRemainingHours(profile: UserProfile | null): number {
    if (!profile || !profile.last_updated_at) {
      return 0
    }

    const lastUpdate = new Date(profile.last_updated_at).getTime()
    const now = Date.now()
    const elapsed = now - lastUpdate
    const remaining = this.CACHE_EXPIRE_MS - elapsed
    return Math.max(0, Math.floor(remaining / (60 * 60 * 1000)))
  }

  /**
   * 获取用户的历史持仓（最近 N 条，按时间倒序）
   */
  getUserPositions(traderId: string, limit: number = 30): UserPosition[] {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT 
        trader_id, event_id, event_title, question, tags,
        current_shares, current_value, invested_usd,
        unrealized_gain_usd, realized_gain_usd, overall_gain_usd,
        created_at, updated_at
      FROM user_positions
      WHERE trader_id = ?
      ORDER BY updated_at DESC
      LIMIT ?
    `)

    return stmt.all(traderId, limit) as UserPosition[]
  }

  /**
   * 批量保存用户持仓
   */
  batchSaveUserPositions(positions: Partial<UserPosition>[]): number {
    const db = getDatabase()
    const now = new Date().toISOString()

    const stmt = db.prepare(`
      INSERT OR REPLACE INTO user_positions
      (trader_id, event_id, event_title, question, tags,
       current_shares, current_value, invested_usd,
       unrealized_gain_usd, realized_gain_usd, overall_gain_usd,
       updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    let savedCount = 0

    const insertMany = db.transaction((positions: Partial<UserPosition>[]) => {
      for (const pos of positions) {
        try {
          stmt.run(
            pos.trader_id,
            pos.event_id,
            pos.event_title || '',
            pos.question || '',
            pos.tags || '',
            pos.current_shares || 0,
            pos.current_value || 0,
            pos.invested_usd || 0,
            pos.unrealized_gain_usd || 0,
            pos.realized_gain_usd || 0,
            pos.overall_gain_usd || 0,
            now
          )
          savedCount++
        } catch (error) {
          console.error(`保存用户持仓失败 (${pos.trader_id}):`, error)
        }
      }
    })

    insertMany(positions)
    return savedCount
  }

  /**
   * 保存或更新用户画像
   */
  saveUserProfile(profile: Partial<UserProfile>): void {
    const db = getDatabase()
    const now = new Date().toISOString()

    const stmt = db.prepare(`
      INSERT OR REPLACE INTO user_profiles
      (trader_id, trader_name, active_positions, total_positions, event_ct,
       total_current_value, win_amount, loss_amount, overall_gain,
       win_count, win_rate, rank, tag, tags,
       arbitrage_level, arbitrage_score, arbitrage_reason,
       sports_pnl, overall_pnl, last_event_time,
       wallet_created_at, closed_positions_count,
       last_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    stmt.run(
      profile.trader_id,
      profile.trader_name || '',
      profile.active_positions || 0,
      profile.total_positions || 0,
      profile.event_ct || 0,
      profile.total_current_value || 0,
      profile.win_amount || 0,
      profile.loss_amount || 0,
      profile.overall_gain || 0,
      profile.win_count || 0,
      profile.win_rate || 0,
      profile.rank || 0,
      profile.tag || '',
      profile.tags || '',
      profile.arbitrage_level || 'NORMAL',
      profile.arbitrage_score || 0,
      profile.arbitrage_reason || '',
      profile.sports_pnl || 0,
      profile.overall_pnl || 0,
      profile.last_event_time || null,
      profile.wallet_created_at || null,
      profile.closed_positions_count || 0,
      now
    )
  }

  /**
   * @deprecated 此方法已废弃，Smart Score 现在存储在 user_sports_profiles 表中
   * 
   * 分析并保存用户画像（核心方法）
   * 
   * 流程：
   * 1. 获取用户的 Dashboard 数据（基础统计）
   * 2. 获取用户的历史持仓（最近 30 条）
   * 3. 使用 V12.2 算法计算 Smart Score
   * 4. 保存到数据库
   */
  analyzeAndSaveProfile(
    traderId: string,
    dashboardData: any,
    positions: UserPosition[]
  ): UserProfile {
    // 注意：此方法已废弃，仅保留基础 Dashboard 数据保存
    const baseProfile: Partial<UserProfile> = {
      trader_id: traderId,
      trader_name: dashboardData.trader_name || '',
      active_positions: dashboardData.active_positions || 0,
      total_positions: dashboardData.total_positions || 0,
      event_ct: dashboardData.event_ct || 0,
      total_current_value: dashboardData.total_current_value || 0,
      win_amount: dashboardData.win_amount || 0,
      loss_amount: dashboardData.loss_amount || 0,
      overall_gain: dashboardData.overall_gain || 0,
      win_count: dashboardData.win_count || 0,
      win_rate: dashboardData.win_rate || 0,
      rank: dashboardData.rank || 0,
      tag: dashboardData.tag || '',
      tags: dashboardData.tags || ''
    }

    // 保存到数据库（不再包含 Smart Score）
    this.saveUserProfile(baseProfile)

    return baseProfile as UserProfile
  }

  /**
   * 获取所有用户画像（支持排序和筛选）
   */
  getAllProfiles(options?: {
    minScore?: number
    level?: string
    orderBy?: string
    limit?: number
  }): UserProfile[] {
    const db = getDatabase()

    let query = 'SELECT * FROM user_profiles WHERE 1=1'
    const params: any[] = []

    if (options?.minScore !== undefined) {
      query += ' AND smart_score >= ?'
      params.push(options.minScore)
    }

    if (options?.level) {
      query += ' AND smart_level = ?'
      params.push(options.level)
    }

    const validOrderFields = ['smart_score', 'overall_gain', 'win_rate', 'lifetime_invested']
    const orderField = options?.orderBy && validOrderFields.includes(options.orderBy)
      ? options.orderBy
      : 'smart_score'

    query += ` ORDER BY ${orderField} DESC`

    if (options?.limit) {
      query += ' LIMIT ?'
      params.push(options.limit)
    }

    const stmt = db.prepare(query)
    return stmt.all(...params) as UserProfile[]
  }

  /**
   * 更新用户的最后交易时间
   */
  updateLastEventTime(traderId: string, lastEventTime: string): boolean {
    const db = getDatabase()
    const stmt = db.prepare(`
      UPDATE user_profiles 
      SET last_event_time = ?
      WHERE trader_id = ?
    `)
    const result = stmt.run(lastEventTime, traderId)
    return result.changes > 0
  }
}

export const userProfileRepository = new UserProfileRepository()
