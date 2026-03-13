import getDatabase from '../db'
import { analyzeSportsTrader, getTraderPersona } from '@/utils/sports-trader-analyzer'
import { identifyMarket } from '@/config/markets'

export interface UserSportsProfile {
  trader_id: string
  market: string  // 市场名称：NFL, NBA, MLB, Soccer, etc.
  trader_name?: string

  // V15 最终评分
  smart_score: number
  smart_level: string
  smart_label: string

  // V15 基础分组成
  recent_pf: number           // 近期PF（limit50 TOP80%）
  history_pf: number          // 历史PF（全量 TOP80%）
  recent_pf_score: number     // 近期PF得分（满分60）
  history_pf_score: number    // 历史PF得分（满分40）
  base_score: number          // 基础分（满分100）

  // V15 因子
  credibility_factor: number  // 可信度因子（0.3-1.0）
  gini: number                // Gini系数（0-1）
  gini_factor: number         // Gini因子（0.85-1.05）
  scalping_factor: number     // 剥头皮因子（0.3-1.0）
  win_rate_factor: number     // 胜率因子（0.8-1.1）
  avg_win_roi: number         // 平均盈利ROI(%)

  // 该市场统计数据
  sample_count: number        // 该市场样本数（limit50）
  heavy_trades_count: number  // 重仓单数（TOP80%）
  market_positions_count: number
  market_invested: number
  market_gain: number
  market_win_rate: number
  true_win_rate: number      // 真实胜率（已剔除小额测试单）
  median_invested: number     // 历史投入中位数（用于计算置信度）

  remark?: string  // 用户备注（手动填写）
  created_at?: string
  last_updated_at?: string
}

export interface SportsPosition {
  trader_id: string
  event_id: string
  event_title?: string
  question?: string
  tags?: string
  invested_usd: number
  overall_gain_usd: number
  current_value?: number
  event_time?: string
  created_at?: string
  updated_at?: string
}

// 支持的市场列表
const SUPPORTED_MARKETS = ['NFL', 'NBA', 'MLB', 'CFB', 'Soccer', 'NHL', 'MMA', 'UFC']

export class UserSportsProfileRepository {
  /**
   * 获取用户在某个市场的 Sports 画像
   */
  getSportsProfile(traderId: string, market: string): UserSportsProfile | null {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT * FROM user_sports_profiles
      WHERE trader_id = ? AND market = ?
    `)

    const profile = stmt.get(traderId, market) as UserSportsProfile | undefined
    return profile || null
  }

  /**
   * 获取用户在所有市场的 Sports 画像
   */
  getAllMarketsForTrader(traderId: string): UserSportsProfile[] {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT * FROM user_sports_profiles
      WHERE trader_id = ?
      ORDER BY smart_score DESC
    `)

    return stmt.all(traderId) as UserSportsProfile[]
  }

  /**
   * 获取用户的 Sports 持仓（全量，按时间倒序）
   */
  getSportsPositions(traderId: string): SportsPosition[] {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT 
        trader_id, event_id, event_title, question, tags,
        invested_usd, overall_gain_usd, current_value,
        event_time, created_at, updated_at
      FROM user_positions
      WHERE trader_id = ?
        AND (tags LIKE '%Sports%' OR tags LIKE '%Games%')
      ORDER BY event_time DESC
    `)

    return stmt.all(traderId) as SportsPosition[]
  }

  /**
   * 获取用户在某个市场的持仓
   */
  getMarketPositions(traderId: string, market: string): SportsPosition[] {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT 
        trader_id, event_id, event_title, question, tags,
        invested_usd, overall_gain_usd, current_value,
        event_time, created_at, updated_at
      FROM user_positions
      WHERE trader_id = ?
        AND tags LIKE ?
      ORDER BY event_time DESC
    `)

    return stmt.all(traderId, `%${market}%`) as SportsPosition[]
  }

  /**
   * 按市场分组持仓
   */
  private groupPositionsByMarket(positions: SportsPosition[]): Map<string, SportsPosition[]> {
    const marketGroups = new Map<string, SportsPosition[]>()

    for (const pos of positions) {
      const market = identifyMarket(pos.tags || '')

      if (!marketGroups.has(market)) {
        marketGroups.set(market, [])
      }
      marketGroups.get(market)!.push(pos)
    }

    return marketGroups
  }

  /**
   * 分析并保存 Sports 画像（按市场分别计算）
   * 
   * @param traderId 交易员 ID
   * @param traderName 交易员名称
   * @param allSportsPositions 所有 Sports 持仓（已按时间倒序）
   * @returns 所有市场的画像数组
   */
  analyzeAndSaveSportsProfiles(
    traderId: string,
    traderName: string,
    allSportsPositions: SportsPosition[]
  ): UserSportsProfile[] {
    const results: UserSportsProfile[] = []

    // 1. 按市场分组
    const marketGroups = this.groupPositionsByMarket(allSportsPositions)

    // 2. 对每个市场分别计算
    for (const [market, positions] of Array.from(marketGroups.entries())) {
      const settledPositions = positions.filter((p: SportsPosition) => (p.current_value || 0) <= 2)
      // V15：取已结算的最近 50 条用于算分
      const recent50 = settledPositions.slice(0, 50)
      if (recent50.length < 3) {
        const totalInvested = settledPositions.reduce((sum: number, p: SportsPosition) => sum + p.invested_usd, 0)
        const totalGain = settledPositions.reduce((sum: number, p: SportsPosition) => sum + p.overall_gain_usd, 0)
        const totalWins = settledPositions.filter((p: SportsPosition) => p.overall_gain_usd > 0).length
        const totalWinRate = settledPositions.length > 0 ? Math.round((totalWins / settledPositions.length) * 1000) / 10 : 0
        const profile = this.saveMarketProfile({
          trader_id: traderId,
          market,
          trader_name: traderName,
          smart_score: 0,
          smart_level: 'NOISE',
          smart_label: '样本不足',
          recent_pf: 0, history_pf: 0,
          recent_pf_score: 0, history_pf_score: 0, base_score: 0,
          credibility_factor: 1, gini: 0, gini_factor: 1,
          scalping_factor: 1, win_rate_factor: 1, avg_win_roi: 0,
          sample_count: recent50.length,
          heavy_trades_count: 0,
          market_positions_count: positions.length,
          market_invested: totalInvested,
          market_gain: totalGain,
          market_win_rate: totalWinRate,
          true_win_rate: 0
        })
        results.push(profile)
        continue
      }
      // 统计全量已结算持仓
      const totalInvested = settledPositions.reduce((sum: number, p: SportsPosition) => sum + p.invested_usd, 0)
      const totalGain = settledPositions.reduce((sum: number, p: SportsPosition) => sum + p.overall_gain_usd, 0)
      const totalWins = settledPositions.filter((p: SportsPosition) => p.overall_gain_usd > 0).length
      const totalWinRate = settledPositions.length > 0 ? Math.round((totalWins / settledPositions.length) * 1000) / 10 : 0
      // 计算历史投入中位数（用于置信度计算）
      const investedValues = recent50.map((p: SportsPosition) => p.invested_usd).filter(v => v > 0).sort((a, b) => a - b)
      const medianInvested = investedValues.length > 0
        ? (investedValues.length % 2 === 1
          ? investedValues[Math.floor(investedValues.length / 2)]
          : (investedValues[investedValues.length / 2 - 1] + investedValues[investedValues.length / 2]) / 2)
        : 0
      // V15 算法分析（基于本市场数据）
      const analysis = analyzeSportsTrader(
        {},  // userStats 不再使用
        recent50.map((p: SportsPosition) => ({
          invested_usd: p.invested_usd,
          overall_gain_usd: p.overall_gain_usd
        })),
        settledPositions.map((p: SportsPosition) => ({
          invested_usd: p.invested_usd,
          overall_gain_usd: p.overall_gain_usd
        }))
      )
      const persona = getTraderPersona(analysis.score)
      const profile = this.saveMarketProfile({
        trader_id: traderId,
        market,
        trader_name: traderName,
        smart_score: analysis.score,
        smart_level: persona.level,
        smart_label: persona.label,
        recent_pf: analysis.recent_pf,
        history_pf: analysis.history_pf,
        recent_pf_score: analysis.recent_pf_score,
        history_pf_score: analysis.history_pf_score,
        base_score: analysis.base_score,
        credibility_factor: analysis.credibility_factor,
        gini: analysis.gini,
        gini_factor: analysis.gini_factor,
        scalping_factor: analysis.scalping_factor,
        win_rate_factor: analysis.win_rate_factor,
        avg_win_roi: analysis.avg_win_roi,
        sample_count: analysis.sample_count,
        heavy_trades_count: analysis.heavy_trades_count,
        market_positions_count: positions.length,
        market_invested: analysis.market_invested,
        market_gain: analysis.market_gain,
        market_win_rate: analysis.market_win_rate,
        true_win_rate: analysis.true_win_rate,
        median_invested: medianInvested
      })
      results.push(profile)
    }

    return results
  }

  /**
   * 保存单个市场的 Sports 画像
   */
  private saveMarketProfile(profile: Partial<UserSportsProfile>): UserSportsProfile {
    const db = getDatabase()
    const now = new Date().toISOString()
    // 使用 ON CONFLICT DO UPDATE 保留 remark 字段
    const stmt = db.prepare(`
      INSERT INTO user_sports_profiles
      (trader_id, market, trader_name, smart_score, smart_level, smart_label,
       recent_pf, history_pf, recent_pf_score, history_pf_score, base_score,
       credibility_factor, gini, gini_factor, scalping_factor, win_rate_factor, avg_win_roi,
       sample_count, heavy_trades_count, market_positions_count, market_invested, market_gain, market_win_rate, true_win_rate,
       median_invested, last_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(trader_id, market) DO UPDATE SET
        trader_name = excluded.trader_name,
        smart_score = excluded.smart_score,
        smart_level = excluded.smart_level,
        smart_label = excluded.smart_label,
        recent_pf = excluded.recent_pf,
        history_pf = excluded.history_pf,
        recent_pf_score = excluded.recent_pf_score,
        history_pf_score = excluded.history_pf_score,
        base_score = excluded.base_score,
        credibility_factor = excluded.credibility_factor,
        gini = excluded.gini,
        gini_factor = excluded.gini_factor,
        scalping_factor = excluded.scalping_factor,
        win_rate_factor = excluded.win_rate_factor,
        avg_win_roi = excluded.avg_win_roi,
        sample_count = excluded.sample_count,
        heavy_trades_count = excluded.heavy_trades_count,
        market_positions_count = excluded.market_positions_count,
        market_invested = excluded.market_invested,
        market_gain = excluded.market_gain,
        market_win_rate = excluded.market_win_rate,
        true_win_rate = excluded.true_win_rate,
        median_invested = excluded.median_invested,
        last_updated_at = excluded.last_updated_at
    `)
    stmt.run(
      profile.trader_id,
      profile.market,
      profile.trader_name || '',
      profile.smart_score || 0,
      profile.smart_level || 'NOISE',
      profile.smart_label || '',
      profile.recent_pf || 0,
      profile.history_pf || 0,
      profile.recent_pf_score || 0,
      profile.history_pf_score || 0,
      profile.base_score || 0,
      profile.credibility_factor || 1,
      profile.gini || 0,
      profile.gini_factor || 1,
      profile.scalping_factor || 1,
      profile.win_rate_factor || 1,
      profile.avg_win_roi || 0,
      profile.sample_count || 0,
      profile.heavy_trades_count || 0,
      profile.market_positions_count || 0,
      profile.market_invested || 0,
      profile.market_gain || 0,
      profile.market_win_rate || 0,
      profile.true_win_rate || 0,
      profile.median_invested || 0,
      now
    )
    return profile as UserSportsProfile
  }

  /**
   * 更新用户备注
   */
  updateRemark(traderId: string, market: string, remark: string): boolean {
    const db = getDatabase()
    const stmt = db.prepare(`
      UPDATE user_sports_profiles
      SET remark = ?
      WHERE trader_id = ? AND market = ?
    `)
    const result = stmt.run(remark, traderId, market)
    return result.changes > 0
  }

  /**
   * 获取所有 Sports 画像（支持筛选和排序，JOIN user_profiles 获取 last_event_time）
   */
  getAllSportsProfiles(options?: {
    market?: string
    minScore?: number
    minPf?: number
    minWinRate?: number
    minGain?: number
    level?: string
    orderBy?: string
    limit?: number
  }): (UserSportsProfile & { last_event_time?: string })[] {
    const db = getDatabase()

    let query = `
      SELECT sp.*, up.last_event_time 
      FROM user_sports_profiles sp
      LEFT JOIN user_profiles up ON sp.trader_id = up.trader_id
      WHERE 1=1
    `
    const params: any[] = []

    if (options?.market) {
      query += ' AND sp.market = ?'
      params.push(options.market)
    }

    if (options?.minScore) {
      query += ' AND sp.smart_score >= ?'
      params.push(options.minScore)
    }

    if (options?.minPf) {
      query += ' AND sp.recent_pf >= ?'
      params.push(options.minPf)
    }

    if (options?.minWinRate) {
      query += ' AND sp.market_win_rate >= ?'
      params.push(options.minWinRate)
    }

    if (options?.minGain) {
      query += ' AND sp.market_gain >= ?'
      params.push(options.minGain)
    }

    if (options?.level) {
      query += ' AND sp.smart_level = ?'
      params.push(options.level)
    }

    const validOrderFields = ['smart_score', 'recent_pf', 'market_gain', 'market_win_rate', 'market_invested']
    const orderField = options?.orderBy && validOrderFields.includes(options.orderBy)
      ? `sp.${options.orderBy}`
      : 'sp.smart_score'

    query += ` ORDER BY ${orderField} DESC`

    if (options?.limit) {
      query += ' LIMIT ?'
      params.push(options.limit)
    }

    const stmt = db.prepare(query)
    return stmt.all(...params) as (UserSportsProfile & { last_event_time?: string })[]
  }

  /**
   * 批量保存全量持仓（先删除该用户旧数据，再插入新数据）
   */
  batchSavePositions(positions: Partial<SportsPosition>[]): number {
    if (positions.length === 0) return 0

    const db = getDatabase()
    const now = new Date().toISOString()
    const traderId = positions[0].trader_id

    let savedCount = 0

    const saveAll = db.transaction(() => {
      // 1. 先删除该用户的所有持仓
      const deleteStmt = db.prepare(`
        DELETE FROM user_positions 
        WHERE trader_id = ?
      `)
      deleteStmt.run(traderId)

      // 2. 插入全量新数据
      const insertStmt = db.prepare(`
        INSERT INTO user_positions
        (trader_id, event_id, event_title, question, tags,
         invested_usd, overall_gain_usd, current_value, event_time, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)

      for (const pos of positions) {
        try {
          insertStmt.run(
            pos.trader_id,
            pos.event_id,
            pos.event_title || '',
            pos.question || '',
            pos.tags || '',
            pos.invested_usd || 0,
            pos.overall_gain_usd || 0,
            pos.current_value || 0,
            (pos as any).event_time || null,  // 使用补充的 event_time
            pos.created_at || now,
            pos.updated_at || now
          )
          savedCount++
        } catch (error) {
          console.error(`保存持仓失败 (${pos.trader_id}):`, error)
        }
      }
    })

    saveAll()
    return savedCount
  }
}

export const userSportsProfileRepository = new UserSportsProfileRepository()
