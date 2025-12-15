/**
 * LLM 综合分析器
 * 使用火山方舟 DeepSeek V3 API
 */
import OpenAI from 'openai'
import { agentConfig } from '../config'
import { ANALYZER_SYSTEM_PROMPT } from '../prompts'
import { analysisResultSchema, type EventAnalysisData, type AnalysisResult } from '../schemas'
import { llmLogRepository } from '@/database/repositories/llm-log-repository'

// 创建 OpenAI 客户端（火山方舟兼容）
const client = new OpenAI({
  apiKey: agentConfig.llm.apiKey,
  baseURL: agentConfig.llm.baseURL,
})

/**
 * 分析比赛，返回是否推荐
 */
export async function analyzeEvent(data: EventAnalysisData): Promise<AnalysisResult> {
  const { event } = data
  const prompt = buildPrompt(data)
  const startTime = Date.now()
  let response = ''
  let result: AnalysisResult
  try {
    console.log(`[Analyzer] 分析: ${event.title}`)
    const completion = await client.chat.completions.create({
      model: agentConfig.llm.model,
      temperature: agentConfig.llm.temperature,
      messages: [
        { role: 'system', content: ANALYZER_SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
    })
    response = completion.choices[0]?.message?.content || ''
    console.log(`[Analyzer] 原始响应: ${response}...`)
    result = parseAnalysisResult(response)
    console.log(`[Analyzer] 结果: recommend=${result.recommend}, direction=${result.direction}, confidence=${result.confidence}`)
  } catch (error) {
    console.error('[Analyzer] 调用失败:', error)
    response = error instanceof Error ? error.message : '未知错误'
    result = {
      recommend: false,
      direction: null,
      confidence: 0,
      market_type: null,
      analysis_summary: 'LLM 调用失败',
      risk_warning: null,
    }
  }
  // 记录日志
  const durationMs = Date.now() - startTime
  try {
    llmLogRepository.save({
      event_id: event.event_id,
      event_title: event.title,
      system_prompt: ANALYZER_SYSTEM_PROMPT,
      user_prompt: prompt,
      response,
      parsed_result: JSON.stringify(result),
      recommend: result.recommend ? 1 : 0,
      direction: result.direction,
      market_type: result.market_type,
      confidence: result.confidence,
      analysis_summary: result.analysis_summary,
      risk_warning: result.risk_warning,
      duration_ms: durationMs,
    })
    console.log(`[Analyzer] 日志已保存 (${durationMs}ms)`)
  } catch (e) {
    console.warn('[Analyzer] 保存日志失败:', e)
  }
  return result
}

/**
 * 解析 LLM 返回的 JSON
 */
function parseAnalysisResult(content: string): AnalysisResult {
  try {
    // 提取 JSON（可能被 markdown 代码块包裹）
    let jsonStr = content
    const jsonMatch = content.match(/```(?:json)?\s*([\s\S]*?)\s*```/)
    if (jsonMatch) {
      jsonStr = jsonMatch[1]
    }
    const parsed = JSON.parse(jsonStr)
    // 用 Zod 验证
    return analysisResultSchema.parse(parsed)
  } catch (error) {
    console.error('[Analyzer] JSON 解析失败:', error)
    return {
      recommend: false,
      direction: null,
      confidence: 0,
      market_type: null,
      analysis_summary: '响应解析失败',
      risk_warning: null,
    }
  }
}

// 格式化名称：0x 开头只保留前8位
function formatName(name: string): string {
  if (name.startsWith('0x') && name.length > 10) {
    return name.substring(0, 10)
  }
  return name
}
// 格式化金额：去小数
function formatAmount(amount: number): string {
  return Math.round(amount).toLocaleString()
}

/**
 * 构建 LLM 输入 prompt
 */
function buildPrompt(data: EventAnalysisData): string {
  const { event, top20, radar } = data
  let prompt = `## 比赛信息
- 比赛: ${event.title}
- 时间: ${event.time}
- 类型: ${event.sport_type}

## 头部持仓榜

### TOP3 详情
${top20.top3.map(h => `${h.rank}. ${formatName(h.trader_name)} → ${h.direction} | $${formatAmount(h.invested_usd)} | ROI: ${h.roi > 0 ? '+' : ''}${h.roi}% | Score: ${h.smart_score ?? '-'}`).join('\n')}

- TOP3 平均 ROI: ${top20.top3AvgRoi > 0 ? '+' : ''}${top20.top3AvgRoi}%

### 大师级玩家 (Score ≥60, ${top20.masterCount}人)
${top20.masterHolders.length > 0
      ? top20.masterHolders.map(h => `- ${formatName(h.trader_name)} → ${h.direction} | $${formatAmount(h.invested_usd)} | Score: ${h.smart_score}`).join('\n')
      : '无'}

### 职业群体 (40 ≤ Score < 60, ${top20.proCount}人)
${top20.proHolders.length > 0
      ? top20.proHolders.map(h => `- ${formatName(h.trader_name)} → ${h.direction} | $${formatAmount(h.invested_usd)} | Score: ${h.smart_score}`).join('\n')
      : '无'}

### 完整列表 (${top20.holders.length}人)
${top20.holders.map(h => `${h.rank}. ${formatName(h.trader_name)} → ${h.direction} | $${formatAmount(h.invested_usd)} | ROI: ${h.roi > 0 ? '+' : ''}${h.roi}% | Score: ${h.smart_score ?? '-'}`).join('\n')}
`
  // 雷达信号（如果有）
  if (radar.hasSignal) {
    prompt += `
## 雷达信号 (${radar.signalCount}个聪明钱)
${radar.signals.map(s => `- ${formatName(s.trader_name)} [${s.smart_level}/${s.smart_score}] → ${s.direction} | $${formatAmount(s.invested_usd)} | 置信度: ${s.confidence_ratio ? s.confidence_ratio.toFixed(1) + 'x' : '-'}`).join('\n')}
`
  } else {
    prompt += `
## 雷达信号
无聪明钱信号
`
  }
  prompt += `
请分析以上数据，判断是否有值得下注的机会。`
  return prompt
}
