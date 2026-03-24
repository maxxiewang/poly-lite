/**
 * Smart Money Analyzer 主入口
 * 判断比赛是否值得进行AI深度分析
 */
import { smartMoneyPositionRepository } from '@/database/repositories/smart-money-position-repository'
import { checkConsensus, ConsensusCheckResult } from './consensus-checker'

export interface AnalyzerOptions {
  /** 最小聪明钱持仓人数，默认2 */
  minSmartMoneyCount?: number
  /** 是否跳过LLM共识检查（用于调试） */
  skipConsensusCheck?: boolean
}

export interface ShouldAnalyzeResult {
  /** 是否应进行AI分析 */
  shouldAnalyze: boolean
  /** 原因说明 */
  reason: string
  /** 共识方向（如果有） */
  consensusDirection?: string
  /** 聪明钱持仓人数 */
  smartMoneyCount: number
  /** LLM检查结果（如果有） */
  consensusCheck?: ConsensusCheckResult
}

/**
 * 判断比赛是否应进行AI分析
 * 流程：
 * 1. 检查聪明钱持仓人数
 * 2. LLM判断持仓方向是否一致
 */
export async function shouldAnalyzeEvent(
  eventId: string,
  eventTitle: string,
  options: AnalyzerOptions = {}
): Promise<ShouldAnalyzeResult> {
  const { minSmartMoneyCount = 2, skipConsensusCheck = false } = options
  
  // 步骤1: 检查聪明钱持仓人数
  const positions = smartMoneyPositionRepository.getByEventId(eventId)
  const smartMoneyCount = positions.length
  
  if (smartMoneyCount < minSmartMoneyCount) {
    return {
      shouldAnalyze: false,
      reason: `聪明钱持仓人数不足: ${smartMoneyCount} < ${minSmartMoneyCount}`,
      smartMoneyCount,
    }
  }
  
  // 步骤2: LLM共识检查（可选跳过）
  if (skipConsensusCheck) {
    return {
      shouldAnalyze: true,
      reason: '跳过共识检查（调试模式）',
      smartMoneyCount,
    }
  }
  
  const consensusResult = await checkConsensus(eventId, eventTitle)
  
  // LLM调用失败 - 保守处理，不进行AI分析
  if (!consensusResult.success) {
    return {
      shouldAnalyze: false,
      reason: `共识检查失败: ${consensusResult.error}`,
      smartMoneyCount,
      consensusCheck: consensusResult,
    }
  }
  
  // LLM判断无共识
  if (!consensusResult.hasConsensus) {
    return {
      shouldAnalyze: false,
      reason: consensusResult.reasoning || '持仓方向不一致',
      smartMoneyCount,
      consensusDirection: consensusResult.consensusDirection,
      consensusCheck: consensusResult,
    }
  }
  
  // 通过所有检查
  return {
    shouldAnalyze: true,
    reason: `持仓方向一致: ${consensusResult.consensusDirection}`,
    smartMoneyCount,
    consensusDirection: consensusResult.consensusDirection,
    consensusCheck: consensusResult,
  }
}

/**
 * 批量检查多场比赛
 */
export async function shouldAnalyzeEvents(
  events: Array<{ event_id: string; title: string }>,
  options?: AnalyzerOptions
): Promise<Map<string, ShouldAnalyzeResult>> {
  const results = new Map<string, ShouldAnalyzeResult>()
  
  for (const event of events) {
    const result = await shouldAnalyzeEvent(event.event_id, event.title, options)
    results.set(event.event_id, result)
  }
  
  return results
}
