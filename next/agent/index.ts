/**
 * Agent 主入口 
 * 新架构：候选过滤 → 数据准备 → LLM分析 → 推送
 */
import { getCandidateEvents } from './data/candidate-filter'
import { prepareEventData } from './data/data-preparer'
import { analyzeEvent } from './llm/analyzer'
import { pushToBark, cleanupCache } from './notify/bark'
import type { Recommendation } from './schemas'

export interface AgentResult {
  scanned: number       // 扫描的候选数
  analyzed: number      // LLM 分析的数量
  recommended: number   // 推荐的数量
  pushed: number        // 推送成功的数量
  recommendations: Recommendation[]
}

/**
 * 运行 Agent 主流程
 */
export async function runAgent(): Promise<AgentResult> {
  const result: AgentResult = {
    scanned: 0,
    analyzed: 0,
    recommended: 0,
    pushed: 0,
    recommendations: [],
  }
  console.log('[Agent] ========== 开始扫描 ==========')
  const startTime = Date.now()
  try {
    // Step 1: 获取候选比赛
    const candidates = await getCandidateEvents()
    result.scanned = candidates.length
    if (candidates.length === 0) {
      console.log('[Agent] 无候选比赛，结束')
      return result
    }
    console.log(`[Agent] 候选比赛: ${candidates.length} 场`)
    // Step 2-4: 逐场分析
    for (const event of candidates) {
      console.log(`\n[Agent] -------- ${event.title} --------`)
      // Step 2: 准备数据（TOP20 + 雷达）
      const data = await prepareEventData(event)
      // 检查数据是否足够
      if (data.top20.holders.length < 3) {
        console.log(`[Agent] 跳过: 持仓数据不足 (${data.top20.holders.length}人)`)
        continue
      }
      // Step 3: LLM 分析（所有模型并行）
      result.analyzed++
      const { primary, results: modelResults } = await analyzeEvent(data)
      // 查找 Claude 的结果（model_name 包含 claude）
      const claudeResult = modelResults.find(r => r.modelName.toLowerCase().includes('claude'))
      // 以 Claude 结果为准决定是否推送，如果没有 Claude 则用主结果
      const decisionResult = claudeResult?.result || primary
      const decisionModel = claudeResult?.modelName || 'primary'
      if (!decisionResult.recommend) {
        console.log(`[Agent] SKIP (${decisionModel}): ${decisionResult.analysis_summary}`)
        continue
      }
      result.recommended++
      // 构建推荐（recommend=true 时 direction 和 market_type 必有值）
      const recommendation: Recommendation = {
        event_id: event.event_id,
        event_title: event.title,
        start_time: event.enddate,
        direction: decisionResult.direction || '',
        market_type: decisionResult.market_type || '',
        confidence: decisionResult.confidence,
        analysis_summary: decisionResult.analysis_summary,
        risk_warning: decisionResult.risk_warning,
      }
      result.recommendations.push(recommendation)
      // Step 4: 推送 Bark（以 Claude 结果为准）
      console.log(`[Agent] BET (${decisionModel}): ${decisionResult.direction} @ ${decisionResult.confidence}%`)
      const pushed = await pushToBark(recommendation)
      if (pushed) {
        result.pushed++
      }
    }
  } catch (error) {
    console.error('[Agent] 运行异常:', error)
  }
  // 清理过期缓存
  cleanupCache()
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
  console.log(`\n[Agent] ========== 扫描完成 (${elapsed}s) ==========`)
  console.log(`[Agent] 统计: 扫描=${result.scanned}, 分析=${result.analyzed}, 推荐=${result.recommended}, 推送=${result.pushed}`)
  return result
}

// 导出子模块
export { agentConfig } from './config'
export * from './schemas'
