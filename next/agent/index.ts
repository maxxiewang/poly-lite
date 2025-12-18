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
      // Step 3: LLM 分析
      result.analyzed++
      const analysisResult = await analyzeEvent(data)
      if (!analysisResult.recommend) {
        console.log(`[Agent] SKIP: ${analysisResult.analysis_summary}`)
        continue
      }
      result.recommended++
      // 构建推荐（recommend=true 时 direction 和 market_type 必有值）
      const recommendation: Recommendation = {
        event_id: event.event_id,
        event_title: event.title,
        start_time: event.enddate,
        direction: analysisResult.direction || '',
        market_type: analysisResult.market_type || '',
        confidence: analysisResult.confidence,
        analysis_summary: analysisResult.analysis_summary,
        risk_warning: analysisResult.risk_warning,
      }
      result.recommendations.push(recommendation)
      // Step 4: 推送 Bark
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
