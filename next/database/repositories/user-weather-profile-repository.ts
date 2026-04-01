import getDatabase from '../db'

export interface UserWeatherProfile {
  trader_id: string
  trader_name: string
  smart_score: number
  smart_level: string
  smart_label: string
  total_roi: number
  total_win_rate: number
  profit_factor: number
  avg_win: number
  avg_loss: number
  weather_concentration: number
  total_trades: number
  total_invested: number
  total_realized_gain: number
  remark?: string
  created_at?: string
  last_updated_at?: string
}

export class UserWeatherProfileRepository {
  /**
   * 获取单个用户的 Weather 画像
   */
  getWeatherProfile(traderId: string): UserWeatherProfile | null {
    const db = getDatabase()
    const stmt = db.prepare(`
      SELECT * FROM user_weather_profiles
      WHERE trader_id = ?
    `)
    return stmt.get(traderId) as UserWeatherProfile | null
  }

  /**
   * 获取所有 Weather 画像（支持筛选和排序）
   */
  getAllWeatherProfiles(options?: {
    minScore?: number
    minWinRate?: number
    minProfitFactor?: number
    minConcentration?: number
    level?: string
    orderBy?: string
    limit?: number
  }): UserWeatherProfile[] {
    const db = getDatabase()

    let query = `
      SELECT * FROM user_weather_profiles
      WHERE 1=1
    `
    const params: any[] = []

    if (options?.minScore && options.minScore > 0) {
      query += ' AND smart_score >= ?'
      params.push(options.minScore)
    }

    if (options?.minWinRate && options.minWinRate > 0) {
      query += ' AND total_win_rate >= ?'
      params.push(options.minWinRate)
    }

    if (options?.minProfitFactor && options.minProfitFactor > 0) {
      query += ' AND profit_factor >= ?'
      params.push(options.minProfitFactor)
    }

    if (options?.minConcentration && options.minConcentration > 0) {
      query += ' AND weather_concentration >= ?'
      params.push(options.minConcentration)
    }

    if (options?.level) {
      query += ' AND smart_level = ?'
      params.push(options.level)
    }

    // 排序
    const orderBy = options?.orderBy || 'smart_score'
    query += ` ORDER BY ${orderBy} DESC`

    // 限制数量
    const limit = options?.limit || 100
    query += ' LIMIT ?'
    params.push(limit)

    const stmt = db.prepare(query)
    return stmt.all(...params) as UserWeatherProfile[]
  }

  /**
   * 更新用户备注
   */
  updateRemark(traderId: string, remark: string): boolean {
    const db = getDatabase()
    const stmt = db.prepare(`
      UPDATE user_weather_profiles
      SET remark = ?
      WHERE trader_id = ?
    `)
    const result = stmt.run(remark, traderId)
    return result.changes > 0
  }

  /**
   * 获取等级分布统计
   */
  getLevelStats(): { level: string; count: number }[] {
    const db = getDatabase()
    const stmt = db.prepare(`
      SELECT smart_level as level, COUNT(*) as count
      FROM user_weather_profiles
      GROUP BY smart_level
      ORDER BY count DESC
    `)
    return stmt.all() as { level: string; count: number }[]
  }
}

export const userWeatherProfileRepository = new UserWeatherProfileRepository()
