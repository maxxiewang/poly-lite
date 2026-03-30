import { polymarketAnalytics } from '@/services/polymarket-analytics'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { userProfileRepository } from '@/database/repositories/user-profile-repository'
import { detectArbitrage, detectOldArbitrage } from '@/utils/arbitrage-detector'

interface LeaderboardData {
  rank: string
  proxyWallet: string
  userName: string
  xUsername: string
  verifiedBadge: boolean
  vol: number
  pnl: number
  profileImage: string
}

export interface CollectResult {
  trader_id: string
  status: 'success' | 'failed' | 'skipped'
  message?: string
  trader_name?: string
  markets_count?: number
  top_market?: string
  smart_score?: number
  smart_level?: string
  smart_label?: string
  arbitrage_level?: string
  arbitrage_score?: number
  is_arbitrage?: boolean
  from_cache?: boolean
}

/**
 * 获取用户的 Leaderboard 数据（sports_pnl 和 overall_pnl）
 * 返回整数值（去掉小数点）
 */
export async function getLeaderboardPnl(traderId: string): Promise<{ sports_pnl: number; overall_pnl: number }> {
  const defaultResult = { sports_pnl: 0, overall_pnl: 0 }

  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 10000)

    const sportsUrl = `https://data-api.polymarket.com/v1/leaderboard?category=SPORTS&timePeriod=ALL&orderBy=PNL&limit=25&user=${traderId}`
    const overallUrl = `https://data-api.polymarket.com/v1/leaderboard?category=OVERALL&timePeriod=ALL&orderBy=PNL&limit=25&user=${traderId}`

    const [sportsResponse, overallResponse] = await Promise.all([
      fetch(sportsUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          'Accept': 'application/json',
        },
        signal: controller.signal,
      }),
      fetch(overallUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          'Accept': 'application/json',
        },
        signal: controller.signal,
      }),
    ])

    clearTimeout(timeoutId)

    let sportsPnl = 0
    let overallPnl = 0

    if (sportsResponse.ok) {
      const sportsData = await sportsResponse.json()
      if (Array.isArray(sportsData) && sportsData.length > 0) {
        sportsPnl = Math.floor(sportsData[0].pnl || 0)
      }
    }

    if (overallResponse.ok) {
      const overallData = await overallResponse.json()
      if (Array.isArray(overallData) && overallData.length > 0) {
        overallPnl = Math.floor(overallData[0].pnl || 0)
      }
    }
    return { sports_pnl: sportsPnl, overall_pnl: overallPnl }
  } catch (error: any) {
    return defaultResult
  }
}

/**
 * 采集用户画像并计算 Smart Score
 * 核心流程：获取 Dashboard → 套利检测 → 获取持仓 → 补充时间 → 计算评分
 * 
 * 容错机制：外部 API 失败时不阻塞流程
 * - 有旧的 Smart Score → 使用旧值
 * - 没有旧值 → 返回空，继续流程
 */
export async function collectAndCalculateSmartScore(
  traderId: string,
  options?: { traderName?: string; rank?: number; tag?: string; skipArbitrageCheck?: boolean }
): Promise<CollectResult> {
  const { traderName = '', rank = 0, tag = '', skipArbitrageCheck = false } = options || {}
  const shortId = traderId.slice(0, 10)

  // 辅助函数：尝试使用旧数据返回
  const tryUseOldData = (reason: string): CollectResult | null => {
    const oldProfiles = userSportsProfileRepository.getAllMarketsForTrader(traderId)
    if (oldProfiles.length > 0) {
      const topProfile = oldProfiles.sort((a, b) => b.smart_score - a.smart_score)[0]
      console.log(`[USER-COLLECTOR:${shortId}] ${reason}，使用旧数据: ${oldProfiles.length} 个市场画像`)
      return {
        trader_id: traderId,
        status: 'success',
        trader_name: traderName,
        markets_count: oldProfiles.length,
        top_market: topProfile?.market,
        smart_score: topProfile?.smart_score,
        smart_level: topProfile?.smart_level,
        smart_label: topProfile?.smart_label,
        is_arbitrage: false,
        from_cache: true,
        message: `${reason}，使用旧数据`
      }
    }
    return null
  }

  // 辅助函数：返回空数据（不阻塞流程）
  const returnEmpty = (reason: string): CollectResult => {
    console.log(`[USER-COLLECTOR:${shortId}] ${reason}，返回空数据`)
    return {
      trader_id: traderId,
      status: 'success',
      trader_name: traderName,
      markets_count: 0,
      is_arbitrage: false,
      message: `${reason}，暂无数据`
    }
  }

  let arbitrageResult
  let dashboard
  let useNewMethod = false
  // 1. 先尝试使用旧方法（通过 Dashboard 数据）
  try {
    dashboard = await polymarketAnalytics.getTraderDashboard(traderId)
    if (dashboard) {
      arbitrageResult = detectOldArbitrage({
        active_positions: dashboard.active_positions || 0,
        total_positions: dashboard.total_positions || 0,
        event_ct: dashboard.event_ct || 1
      })
    } else {
      throw new Error('Dashboard 数据为空')
    }
  } catch (err: any) {
    console.log(`[USER-COLLECTOR:${shortId}] 旧方法失败，使用新方法: ${err?.message}`)
    useNewMethod = true
    // 2. 旧方法失败，使用新方法（官方 API）
    try {
      arbitrageResult = await detectArbitrage(traderId)
    } catch (detectErr: any) {
      // 套利检测也失败，尝试使用旧数据或返回空
      console.error(`[USER-COLLECTOR:${shortId}] 套利检测失败: ${detectErr?.message}`)
      const oldResult = tryUseOldData('套利检测失败')
      if (oldResult) return oldResult
      return returnEmpty('套利检测失败')
    }
  }
  // 3. 获取 Leaderboard PNL 数据（sports_pnl 和 overall_pnl），本地模式跳过
  let sports_pnl = 0, overall_pnl = 0
  if (process.env.NODE_ENV !== 'development') {
    const pnlResult = await getLeaderboardPnl(traderId)
    sports_pnl = pnlResult.sports_pnl
    overall_pnl = pnlResult.overall_pnl
  }

  // 3.1 获取钱包创建时间和已结算仓位数量
  let wallet_created_at: string | null = null
  let closed_positions_count = 0
  try {
    const profileUrl = `https://gamma-api.polymarket.com/public-profile?address=${traderId}`
    const profileRes = await fetch(profileUrl, { headers: { Accept: 'application/json' } })
    if (profileRes.ok) {
      const profileData = await profileRes.json()
      wallet_created_at = profileData.createdAt || null

      if (wallet_created_at) {
        const createdDate = new Date(wallet_created_at)
        const now = new Date()
        const daysDiff = (now.getTime() - createdDate.getTime()) / (1000 * 60 * 60 * 24)

        if (daysDiff <= 45) {
          const closedUrl = `https://data-api.polymarket.com/closed-positions?user=${traderId}&limit=50`
          const closedRes = await fetch(closedUrl, { headers: { Accept: 'application/json' } })
          if (closedRes.ok) {
            const closedData = await closedRes.json()
            const closedPositions = Array.isArray(closedData) ? closedData : (closedData.positions || [])
            closed_positions_count = closedPositions.length >= 50 ? 50 : closedPositions.length
          }
        }
      }
    }
  } catch (error) {
    console.error(`[USER-COLLECTOR:${shortId}] 获取钱包信息失败:`, error)
  }

  // 4. 保存 Dashboard 数据到 user_profiles
  // 当使用新方法时，保留数据库中已有的 active_positions, total_positions, event_ct 等字段
  let existingProfile = null
  if (useNewMethod) {
    existingProfile = userProfileRepository.getUserProfile(traderId)
  }

  // 5. 套利等级保护：如果数据库中已有更高的套利等级，保留原有判定，防止误降级
  const arbitrageLevelOrder: Record<string, number> = {
    'EXTREME': 4,
    'HIGH': 3,
    'MEDIUM': 2,
    'LOW': 1,
    'NORMAL': 0
  }
  let finalArbitrageLevel = arbitrageResult.arbitrage_level
  let finalArbitrageScore = arbitrageResult.arbitrage_score
  let finalArbitrageReason = arbitrageResult.arbitrage_reason

  if (useNewMethod && existingProfile?.arbitrage_level) {
    const existingOrder = arbitrageLevelOrder[existingProfile.arbitrage_level] || 0
    const newOrder = arbitrageLevelOrder[arbitrageResult.arbitrage_level] || 0
    if (existingOrder > newOrder) {
      finalArbitrageLevel = existingProfile.arbitrage_level as typeof arbitrageResult.arbitrage_level
      finalArbitrageScore = existingProfile.arbitrage_score || arbitrageResult.arbitrage_score
      finalArbitrageReason = existingProfile.arbitrage_reason || arbitrageResult.arbitrage_reason
      console.log(`[USER-COLLECTOR:${shortId}] 保留原有套利等级: ${finalArbitrageLevel}(${finalArbitrageScore})`)
    }
  }

  userProfileRepository.saveUserProfile({
    trader_id: traderId,
    trader_name: traderName,
    active_positions: dashboard?.active_positions ?? existingProfile?.active_positions ?? 0,
    total_positions: dashboard?.total_positions ?? existingProfile?.total_positions ?? 0,
    event_ct: dashboard?.event_ct ?? existingProfile?.event_ct ?? 1,
    total_current_value: existingProfile?.total_current_value ?? 0,
    win_amount: existingProfile?.win_amount ?? 0,
    loss_amount: existingProfile?.loss_amount ?? 0,
    overall_gain: dashboard?.total_pnl ?? existingProfile?.overall_gain ?? 0,
    win_count: existingProfile?.win_count ?? 0,
    win_rate: dashboard?.win_rate ?? existingProfile?.win_rate ?? 0,
    rank: rank || existingProfile?.rank || 0,
    tag: tag || existingProfile?.tag || '',
    tags: existingProfile?.tags || '',
    arbitrage_level: finalArbitrageLevel,
    arbitrage_score: finalArbitrageScore,
    arbitrage_reason: finalArbitrageReason,
    sports_pnl: sports_pnl,
    overall_pnl: overall_pnl,
    wallet_created_at: wallet_created_at,
    closed_positions_count: closed_positions_count
  })
  // 6. 高套利账号跳过持仓采集（除非显式跳过检查）
  if (!skipArbitrageCheck && (finalArbitrageLevel === 'EXTREME' || finalArbitrageLevel === 'HIGH')) {
    return {
      trader_id: traderId,
      status: 'skipped',
      message: `${finalArbitrageLevel}套利账号`,
      trader_name: traderName,
      arbitrage_level: finalArbitrageLevel,
      arbitrage_score: finalArbitrageScore,
      is_arbitrage: true
    }
  }
  // 6. 获取历史持仓，网络API，analytics的/traders-positions 接口
  let positions
  try {
    positions = await polymarketAnalytics.getTraderPositions(traderId)
  } catch (err: any) {
    console.error(`[USER-COLLECTOR:${shortId}] 持仓请求异常: ${err?.message}`)
    // 尝试使用旧数据兜底，或返回空数据（不阻塞流程）
    const oldResult = tryUseOldData('持仓请求异常')
    if (oldResult) {
      oldResult.arbitrage_level = finalArbitrageLevel
      oldResult.arbitrage_score = finalArbitrageScore
      return oldResult
    }
    const emptyResult = returnEmpty('持仓请求异常')
    emptyResult.arbitrage_level = finalArbitrageLevel
    emptyResult.arbitrage_score = finalArbitrageScore
    return emptyResult
  }
  if (!positions || positions.length === 0) {
    return { trader_id: traderId, status: 'failed', message: '无历史持仓' }
  }
  // 7. 筛选 Sports/Games 持仓
  const sportsPositions = positions.filter(p => {
    const tags = p.tags || ''
    return tags.includes('Sports') || tags.includes('Games')
  })
  if (sportsPositions.length === 0) {
    return { trader_id: traderId, status: 'failed', message: '无 Sports/Games 持仓' }
  }
  // 8. 补充 event_time，本地模式跳过（直接用原始数据）
  let enrichedPositions = sportsPositions.map(p => ({
    trader_id: traderId,
    event_id: p.event_id || '',
    event_title: p.event_title || '',
    question: p.question || '',
    tags: p.tags || '',
    invested_usd: p.invested_usd || 0,
    overall_gain_usd: p.overall_gain_usd || 0,
    current_value: p.current_value || 0,
    created_at: p.created_at,
    updated_at: p.updated_at
  }))
  if (process.env.NODE_ENV !== 'development') {
    const { eventTimeEnricher } = await import('@/services/event-time-enricher')
    enrichedPositions = await eventTimeEnricher.enrichPositions(enrichedPositions) as typeof enrichedPositions
  }
  // 9. 保存持仓
  userSportsProfileRepository.batchSavePositions(enrichedPositions)
  // 10. 计算并保存 Sports 画像
  const dbSportsPositions = userSportsProfileRepository.getSportsPositions(traderId)
  const profiles = userSportsProfileRepository.analyzeAndSaveSportsProfiles(
    traderId,
    traderName,
    dbSportsPositions
  )
  // 11. 计算并更新 last_event_time（只取小于等于今天的日期）
  const today = new Date().toISOString().slice(0, 10)
  const lastEventTime = dbSportsPositions
    .map(p => p.event_time)
    .filter(t => t && t.slice(0, 10) <= today)
    .sort((a, b) => (b || '').localeCompare(a || ''))[0] || null
  if (lastEventTime) {
    userProfileRepository.updateLastEventTime(traderId, lastEventTime)
  }
  // 11. 返回结果
  const topProfile = profiles.sort((a, b) => b.smart_score - a.smart_score)[0]
  return {
    trader_id: traderId,
    status: 'success',
    trader_name: traderName,
    markets_count: profiles.length,
    top_market: topProfile?.market,
    smart_score: topProfile?.smart_score,
    smart_level: topProfile?.smart_level,
    smart_label: topProfile?.smart_label,
    arbitrage_level: finalArbitrageLevel,
    arbitrage_score: finalArbitrageScore,
    is_arbitrage: false
  }
}

/**
 * 检查用户画像缓存是否有效（48小时）
 */
export function isProfileCacheValid(traderId: string): { valid: boolean; remainingHours: number } {
  const profile = userProfileRepository.getUserProfile(traderId)
  if (!profile) {
    return { valid: false, remainingHours: 0 }
  }
  const isExpired = userProfileRepository.isProfileExpired(profile)
  const remainingHours = userProfileRepository.getCacheRemainingHours(profile)
  return { valid: !isExpired, remainingHours }
}

/**
 * 获取已缓存的用户画像信息（用于跳过时返回）
 */
export function getCachedProfileInfo(traderId: string): CollectResult | null {
  const profile = userProfileRepository.getUserProfile(traderId)
  if (!profile) return null
  return {
    trader_id: traderId,
    status: 'skipped',
    message: `缓存命中`,
    arbitrage_level: profile.arbitrage_level,
    arbitrage_score: profile.arbitrage_score
  }
}
