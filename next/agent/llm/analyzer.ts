/**
 * LLM 综合分析器
 * 同时调用火山方舟和 OpenRouter API
 */
import OpenAI from 'openai'
import { agentConfig } from '../config'
import { ANALYZER_SYSTEM_PROMPT } from '../prompts'
import { analysisResultSchema, type EventAnalysisData, type AnalysisResult } from '../schemas'
import { llmLogRepository } from '@/database/repositories/llm-log-repository'

// LLM 提供商配置
interface LLMProvider {
  name: string
  client: OpenAI
  model: string
  enabled: boolean
}

// 初始化提供商列表
function initProviders(): LLMProvider[] {
  const providers: LLMProvider[] = []
  const { ark, openrouter } = agentConfig.llm
  if (ark.apiKey && ark.model) {
    providers.push({
      name: ark.name,
      client: new OpenAI({ apiKey: ark.apiKey, baseURL: ark.baseURL }),
      model: ark.model,
      enabled: true,
    })
  }
  if (openrouter.apiKey && openrouter.model) {
    providers.push({
      name: openrouter.name,
      client: new OpenAI({ apiKey: openrouter.apiKey, baseURL: openrouter.baseURL }),
      model: openrouter.model,
      enabled: true,
    })
  }
  return providers
}

const providers = initProviders()

/**
 * 单个提供商调用结果
 */
export interface ProviderResult {
  modelName: string
  result: AnalysisResult
  response: string
  durationMs: number
  success: boolean
}

/**
 * 分析结果（包含所有模型结果）
 */
export interface AnalyzeEventResult {
  primary: AnalysisResult      // 主结果（兼容旧逻辑）
  results: ProviderResult[]    // 所有模型结果
}

/**
 * 调用单个提供商
 */
async function callProvider(
  provider: LLMProvider,
  prompt: string
): Promise<{ response: string; result: AnalysisResult; success: boolean }> {
  try {
    const completion = await provider.client.chat.completions.create({
      model: provider.model,
      temperature: agentConfig.llm.temperature,
      messages: [
        { role: 'system', content: ANALYZER_SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
    })
    const response = completion.choices[0]?.message?.content || ''
    console.log(`[Analyzer][${provider.name}] 响应: ${response.substring(0, 100)}...`)
    const result = parseAnalysisResult(response)
    return { response, result, success: true }
  } catch (error) {
    console.error(`[Analyzer][${provider.name}] 调用失败:`, error)
    return {
      response: error instanceof Error ? error.message : '未知错误',
      result: {
        recommend: false,
        direction: null,
        confidence: 0,
        market_type: null,
        analysis_summary: 'LLM 调用失败',
        risk_warning: null,
      },
      success: false,
    }
  }
}

/**
 * 分析比赛，并行调用所有提供商，返回所有结果
 */
export async function analyzeEvent(data: EventAnalysisData): Promise<AnalyzeEventResult> {
  const { event } = data
  const prompt = buildPrompt(data)
  if (providers.length === 0) {
    console.error('[Analyzer] 没有可用的 LLM 提供商')
    const emptyResult: AnalysisResult = {
      recommend: false,
      direction: null,
      confidence: 0,
      market_type: null,
      analysis_summary: '没有配置 LLM 提供商',
      risk_warning: null,
    }
    return { primary: emptyResult, results: [] }
  }
  console.log(`[Analyzer] 分析: ${event.title} (${providers.length} 个提供商)`)
  // 并行调用所有提供商
  const results = await Promise.all(
    providers.map(async (provider): Promise<ProviderResult> => {
      const startTime = Date.now()
      const { response, result, success } = await callProvider(provider, prompt)
      const durationMs = Date.now() - startTime
      return { modelName: provider.name, result, response, durationMs, success }
    })
  )
  // 保存所有结果到日志
  for (const r of results) {
    try {
      llmLogRepository.save({
        event_id: event.event_id,
        event_title: event.title,
        system_prompt: ANALYZER_SYSTEM_PROMPT,
        user_prompt: prompt,
        response: r.response,
        parsed_result: JSON.stringify(r.result),
        recommend: r.result.recommend ? 1 : 0,
        direction: r.result.direction,
        market_type: r.result.market_type,
        confidence: r.result.confidence,
        analysis_summary: r.result.analysis_summary,
        risk_warning: r.result.risk_warning,
        duration_ms: r.durationMs,
        model_name: r.modelName,
      })
      console.log(`[Analyzer][${r.modelName}] 日志已保存 (${r.durationMs}ms)`)
    } catch (e) {
      console.warn(`[Analyzer][${r.modelName}] 保存日志失败:`, e)
    }
  }
  // 返回所有结果，primary 取第一个成功的
  const successResult = results.find(r => r.success)
  const primary = successResult?.result || results[0].result
  console.log(`[Analyzer] 主结果: recommend=${primary.recommend}`)
  return { primary, results }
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
