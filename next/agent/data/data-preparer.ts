/**
 * 数据准备器
 * 新架构：TOP20 为主 + 雷达辅助 + 聪明钱验证
 * 直接使用原始question字段，让LLM自行理解方向语义
 */
import { positionRepository } from '@/database/repositories/position-repository'
import { smartMoneyPositionRepository } from '@/database/repositories/smart-money-position-repository'
import { agentConfig } from '../config'
import type { CandidateEvent, EventAnalysisData, Top20Data, RadarData, SmartMoneyData, Top20Holder } from '../schemas'

/**
 * 准备比赛分析数据（TOP20 + 雷达 + 聪明钱）
 */
export async function prepareEventData(event: CandidateEvent): Promise<EventAnalysisData> {
  const top20 = await prepareTop20Data(event)
  const radar = await prepareRadarData(event)
  const smartMoney = await prepareSmartMoneyData(event)
  return {
    event: {
      event_id: event.event_id,
      title: event.title,
      time: event.enddate,
      sport_type: event.sport_type || 'Unknown',
    },
    top20,
    radar,
    smartMoney,
  }
}

/**
 * 准备 TOP20 持仓数据（主要数据源）
 */
async function prepareTop20Data(event: CandidateEvent): Promise<Top20Data> {
  const positions = positionRepository.getEventPositions(event.event_id, 'current_value', 50)
  // 过滤套利账号（EXTREME/HIGH）和套利强度（30双边、20多边套利），取前30
  const filtered = positions
    .filter(p => {
      const level = p.arbitrage_level
      const intensity = p.arbitrage_intensity
      // 过滤套利账号（EXTREME/HIGH）
      if (level && (level === 'EXTREME' || level === 'HIGH')) {
        return false
      }
      // 过滤套利强度 30（双边）和 20（多边套利）
      if (intensity === 30 || intensity === 20) {
        return false
      }
      return true
    })
    .slice(0, 30)
  // 转换为 Top20Holder 格式
  const holders: Top20Holder[] = filtered.map((p, idx) => {
    const roi = p.invested_usd > 0 ? (p.overall_gain_usd / p.invested_usd) * 100 : 0
    return {
      rank: idx + 1,
      trader_name: p.trader_name || p.trader_id.slice(0, 8),
      direction: p.question || 'N/A',
      invested_usd: p.invested_usd,
      current_value: p.current_value,
      roi: Math.round(roi * 10) / 10,
      smart_score: p.smart_score ?? null,
      smart_level: p.smart_level ?? null,
    }
  })
  // TOP3
  const top3 = holders.slice(0, 3)
  const top3AvgRoi = top3.length > 0
    ? top3.reduce((sum, h) => sum + h.roi, 0) / top3.length
    : 0
  // 大师级玩家（score >= 65）
  const masterHolders = holders.filter(h => (h.smart_score ?? 0) >= 65)
  // 职业群体（50 <= score < 65）
  const proHolders = holders.filter(h => {
    const score = h.smart_score ?? 0
    return score >= 50 && score < 65
  })
  // 普通玩家（score < 50）
  const normalHolders = holders.filter(h => (h.smart_score ?? 0) < 50)
  return {
    holders,
    top3,
    top3AvgRoi: Math.round(top3AvgRoi * 10) / 10,
    masterHolders,
    masterCount: masterHolders.length,
    proHolders,
    proCount: proHolders.length,
    normalHolders,
    normalCount: normalHolders.length,
  }
}

/**
 * 准备雷达数据
 * 聪明钱信号：score >= 50
 */
async function prepareRadarData(event: CandidateEvent): Promise<RadarData> {
  const positions = positionRepository.getEventPositions(event.event_id, 'current_value', 50)
  // 计算 confidence_ratio（复用 repository 方法）
  const ratioMap = positionRepository.calculateConfidenceRatios(positions, event.tags)
  // 过滤出聪明钱（score >= 50，非套利，非套利强度30/20）
  const signals = positions
    .filter(p => (p.smart_score ?? 0) >= 50)
    .filter(p => {
      const level = p.arbitrage_level
      const intensity = p.arbitrage_intensity
      // 过滤套利账号（EXTREME/HIGH）
      if (level && (level === 'EXTREME' || level === 'HIGH')) {
        return false
      }
      // 过滤套利强度 30（双边）和 20（多边套利）
      if (intensity === 30 || intensity === 20) {
        return false
      }
      return true
    })
    .map(p => ({
      trader_name: p.trader_name || p.trader_id.slice(0, 8),
      direction: p.question || 'N/A',
      invested_usd: p.invested_usd,
      current_value: p.current_value,
      confidence_ratio: ratioMap.get(p.trader_id) ?? null,
      smart_score: p.smart_score ?? 0,
      smart_level: p.smart_level || 'UNKNOWN',
    }))
  return {
    hasSignal: signals.length > 0,
    signals,
    signalCount: signals.length,
  }
}

/**
 * 准备聪明钱数据（Score ≥ 65）
 */
async function prepareSmartMoneyData(event: CandidateEvent): Promise<SmartMoneyData> {
  const positions = smartMoneyPositionRepository.getByEventId(event.event_id)
  // 过滤 Score ≥ 65 的聪明钱
  const filtered = positions.filter(p => (p.smart_score ?? 0) >= 65)
  // 计算 confidence_ratio（复用 positionRepository 方法）
  const ratioMap = positionRepository.calculateConfidenceRatios(
    positions.map(p => ({
      event_id: p.event_id,
      trader_id: p.trader_id,
      trader_name: p.trader_id.slice(0, 8),
      trader_tags: '',
      question: p.title || p.outcome || 'N/A',
      current_shares: p.size || 0,
      current_value: p.current_value || 0,
      invested_usd: p.initial_value || 0,
      unrealized_gain_usd: p.cash_pnl || 0,
      realized_gain_usd: 0,
      overall_gain_usd: p.cash_pnl || 0,
      created_at: p.first_seen_at,
      updated_at: p.updated_at,
      smart_score: p.smart_score ?? 0,
      smart_level: '',
      arbitrage_level: '',
      arbitrage_intensity: 0,
    })),
    event.tags
  )
  // 转换为 SmartMoneyPosition 格式
  const smartMoneyPositions = filtered.map(p => ({
    trader_name: p.trader_id.slice(0, 8),
    direction: p.title && p.outcome ? `${p.title} (${p.outcome})` : (p.outcome || p.title || 'N/A'),
    current_value: p.current_value || 0,
    smart_score: p.smart_score ?? 0,
    confidence_ratio: ratioMap.get(p.trader_id) ?? null,
  }))
  return {
    positions: smartMoneyPositions,
    count: smartMoneyPositions.length,
  }
}
