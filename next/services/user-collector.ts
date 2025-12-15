import { polymarketAnalytics } from '@/services/polymarket-analytics'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { userProfileRepository } from '@/database/repositories/user-profile-repository'
import { detectArbitrage } from '@/utils/arbitrage-detector'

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
}

/**
 * 采集用户画像并计算 Smart Score
 * 核心流程：获取 Dashboard → 套利检测 → 获取持仓 → 补充时间 → 计算评分
 */
export async function collectAndCalculateSmartScore(
  traderId: string,
  options?: { traderName?: string; rank?: number; tag?: string }
): Promise<CollectResult> {
  const { traderName = '', rank = 0, tag = '' } = options || {}
  const shortId = traderId.slice(0, 10)
  // 1. 获取 Dashboard 数据
  console.log(`[Collector:${shortId}] 步骤1: 获取 Dashboard...`)
  let dashboard
  try {
    dashboard = await polymarketAnalytics.getTraderDashboard(traderId)
  } catch (err: any) {
    console.error(`[Collector:${shortId}] Dashboard 请求异常: ${err?.message}`)
    return { trader_id: traderId, status: 'failed', message: `Dashboard异常: ${err?.message}` }
  }
  if (!dashboard) {
    return { trader_id: traderId, status: 'failed', message: '无法获取 Dashboard' }
  }
  console.log(`[Collector:${shortId}] Dashboard OK: positions=${dashboard.active_positions}/${dashboard.total_positions}`)
  // 2. 套利检测
  const arbitrageResult = detectArbitrage({
    active_positions: dashboard.active_positions || 0,
    total_positions: dashboard.total_positions || 0,
    event_ct: dashboard.event_ct || 1
  })
  // 3. 保存 Dashboard 数据到 user_profiles
  // 处理 "Anon (0x...)" 格式：提取括号内的钱包地址
  const extractName = (name?: string) => {
    if (!name) return ''
    const match = name.match(/^Anon \((0x[a-fA-F0-9]+)\)$/)
    return match ? match[1] : name
  }
  const finalTraderName = extractName(traderName) || extractName(dashboard.trader_name) || ''
  userProfileRepository.saveUserProfile({
    trader_id: traderId,
    trader_name: finalTraderName,
    active_positions: dashboard.active_positions || 0,
    total_positions: dashboard.total_positions || 0,
    event_ct: dashboard.event_ct || 1,
    total_current_value: 0,
    win_amount: 0,
    loss_amount: 0,
    overall_gain: dashboard.total_pnl || 0,
    win_count: 0,
    win_rate: dashboard.win_rate || 0,
    rank: rank,
    tag: tag,
    tags: '',
    arbitrage_level: arbitrageResult.arbitrage_level,
    arbitrage_score: arbitrageResult.arbitrage_score,
    arbitrage_reason: arbitrageResult.arbitrage_reason
  })
  // 4. 高套利账号跳过持仓采集
  if (arbitrageResult.arbitrage_level === 'EXTREME' || arbitrageResult.arbitrage_level === 'HIGH') {
    return {
      trader_id: traderId,
      status: 'skipped',
      message: `${arbitrageResult.arbitrage_level}套利账号`,
      trader_name: finalTraderName,
      arbitrage_level: arbitrageResult.arbitrage_level,
      arbitrage_score: arbitrageResult.arbitrage_score,
      is_arbitrage: true
    }
  }
  // 5. 获取历史持仓
  console.log(`[Collector:${shortId}] 步骤5: 获取历史持仓...`)
  let positions
  try {
    positions = await polymarketAnalytics.getTraderPositions(traderId)
  } catch (err: any) {
    console.error(`[Collector:${shortId}] 持仓请求异常: ${err?.message}`)
    return { trader_id: traderId, status: 'failed', message: `持仓异常: ${err?.message}` }
  }
  if (!positions || positions.length === 0) {
    return { trader_id: traderId, status: 'failed', message: '无历史持仓' }
  }
  console.log(`[Collector:${shortId}] 持仓 OK: ${positions.length} 条`)
  // 6. 筛选 Sports/Games 持仓
  const sportsPositions = positions.filter(p => {
    const tags = p.tags || ''
    return tags.includes('Sports') || tags.includes('Games')
  })
  if (sportsPositions.length === 0) {
    return { trader_id: traderId, status: 'failed', message: '无 Sports/Games 持仓' }
  }
  // 7. 补充 event_time
  const { eventTimeEnricher } = await import('@/services/event-time-enricher')
  const enrichedPositions = await eventTimeEnricher.enrichPositions(
    sportsPositions.map(p => ({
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
  )
  // 8. 保存持仓
  const savedCount = userSportsProfileRepository.batchSavePositions(enrichedPositions)
  // 9. 计算并保存 Sports 画像
  const dbSportsPositions = userSportsProfileRepository.getSportsPositions(traderId)
  const profiles = userSportsProfileRepository.analyzeAndSaveSportsProfiles(
    traderId,
    finalTraderName,
    {
      active_positions: dashboard.active_positions || 0,
      total_positions: dashboard.total_positions || 0,
      event_ct: dashboard.event_ct || 1
    },
    dbSportsPositions
  )
  // 10. 返回结果
  const topProfile = profiles.sort((a, b) => b.smart_score - a.smart_score)[0]
  return {
    trader_id: traderId,
    status: 'success',
    trader_name: finalTraderName,
    markets_count: profiles.length,
    top_market: topProfile?.market,
    smart_score: topProfile?.smart_score,
    smart_level: topProfile?.smart_level,
    smart_label: topProfile?.smart_label,
    arbitrage_level: arbitrageResult.arbitrage_level,
    arbitrage_score: arbitrageResult.arbitrage_score,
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
