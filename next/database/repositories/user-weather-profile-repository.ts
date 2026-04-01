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
   * 获取所有 Weather 画像
   */
  getAllWeatherProfiles(limit: number = 200): UserWeatherProfile[] {
    const db = getDatabase()
    const stmt = db.prepare(`
      SELECT * FROM user_weather_profiles
      ORDER BY smart_score DESC
      LIMIT ?
    `)
    return stmt.all(limit) as UserWeatherProfile[]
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
