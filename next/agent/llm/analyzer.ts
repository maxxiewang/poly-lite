/**
 * LLM 综合分析器
 */
import OpenAI from 'openai'
import { agentConfig } from '../config'
import { SYSTEM_PROMPT_V1, SYSTEM_PROMPT_V2 } from '../prompts'
import { analysisResultSchema, type EventAnalysisData, type AnalysisResult } from '../schemas'
import { llmLogRepository } from '@/database/repositories/llm-log-repository'

// LLM 提供商配置
interface LLMProvider {
  name: string
  client: OpenAI
  model: string
  enabled: boolean
  reasoning: boolean  // 是否开启 reasoning 模式
}

// 初始化提供商列表
function initProviders(): LLMProvider[] {
  const providers: LLMProvider[] = []
  const { MINIMAX } = agentConfig.llm
  const configs = [MINIMAX]

  for (const config of configs) {
    if (config.apiKey && config.model) {
      providers.push({
        name: config.name,
        client: new OpenAI({ apiKey: config.apiKey, baseURL: config.baseURL }),
        model: config.model,
        enabled: true,
        reasoning: config.reasoning ?? true,
      })
    }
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
  reasoning?: string
  durationMs: number
  success: boolean
  systemPrompt: string
  userPrompt: string
}

/**
 * 分析结果（包含所有模型结果）
 */
export interface AnalyzeEventResult {
  primary: AnalysisResult      // 主结果（兼容旧逻辑）
  results: ProviderResult[]    // 所有模型结果
  top3: any[]                 // TOP3持仓数据（用于Bark推送）
}

/**
 * 调用单个提供商
 */
async function callProvider(
  provider: LLMProvider,
  prompt: string,
  systemPrompt: string
): Promise<{ response: string; result: AnalysisResult; success: boolean; reasoning?: string }> {
  try {
    // 构建请求参数
    const requestParams: Parameters<typeof provider.client.chat.completions.create>[0] = {
      model: provider.model,
      temperature: agentConfig.llm.temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
    }

    // 如果需要 reasoning 模式（如 MiMO），添加 reasoning 参数
    if (provider.reasoning) {
      Object.assign(requestParams, { reasoning: { enabled: true } })
    }

    const completion = await provider.client.chat.completions.create(requestParams) as OpenAI.Chat.Completions.ChatCompletion
    const message = completion.choices[0]?.message
    const response = message?.content || ''

    const reasoning = extractReasoning(completion, message)

    const result = parseAnalysisResult(response)
    return { response, result, success: true, reasoning }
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
 * 尝试从不同提供商(OpenRouter 等)的响应里提取 reasoning 字段（非标准，尽量兼容）
 */
function extractReasoning(
  completion: OpenAI.Chat.Completions.ChatCompletion,
  message: OpenAI.Chat.Completions.ChatCompletionMessage | undefined
): string | undefined {
  const msgAny = message as unknown as Record<string, unknown> | undefined
  const choiceAny = (completion as unknown as Record<string, any>)?.choices?.[0]

  const candidate =
    msgAny?.reasoning ??
    msgAny?.reasoning_content ??
    msgAny?.reasoning_details ??
    choiceAny?.message?.reasoning ??
    choiceAny?.reasoning ??
    (completion as unknown as Record<string, unknown>)?.reasoning

  if (candidate == null) return undefined

  const str =
    typeof candidate === 'string'
      ? candidate
      : (() => {
        try {
          return JSON.stringify(candidate)
        } catch {
          return String(candidate)
        }
      })()

  // 防止落库过大
  const MAX = 50_000
  return str.length > MAX ? str.slice(0, MAX) : str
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
    return { primary: emptyResult, results: [], top3: [] }
  }
  console.log(`[Analyzer] 分析: ${event.title} (${providers.length} 个提供商)`)
  // 并行调用所有提供商
  const results = await Promise.all(
    providers.map(async (provider): Promise<ProviderResult> => {
      const startTime = Date.now()
      // SYSTEM_PROMPT_V2  需要的
      const useV2Prompt = provider.name === 'MINIMAX' || provider.name === 'MiMo'
      const systemPrompt = useV2Prompt ? SYSTEM_PROMPT_V2 : SYSTEM_PROMPT_V1
      const userPrompt = useV2Prompt ? buildV2Prompt(data) : prompt
      const { response, result, success, reasoning } = await callProvider(provider, userPrompt, systemPrompt)
      const durationMs = Date.now() - startTime
      return { modelName: provider.name, result, response, reasoning, durationMs, success, systemPrompt, userPrompt }
    })
  )
  // 保存所有结果到日志
  for (const r of results) {
    try {
      llmLogRepository.save({
        event_id: event.event_id,
        event_title: event.title,
        system_prompt: r.systemPrompt,
        user_prompt: r.userPrompt,
        response: r.response,
        reasoning: r.reasoning ?? null,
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
  return { primary, results, top3: data.bigPlayerSentiment.top10.slice(0, 3) }
}

/**
 * 解析 LLM 返回的 JSON
 */
function parseAnalysisResult(content: string): AnalysisResult {
  try {
    // 提取 JSON（LLM 可能用 markdown 代码块包裹；有时只有开头没有结尾）
    let jsonStr = content.trim()

    // 1) 标准 fenced code block（有结尾 ```）
    const fenced = jsonStr.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
    if (fenced?.[1]) {
      jsonStr = fenced[1].trim()
    } else if (jsonStr.startsWith('```')) {
      // 2) 只有开头 fence：去掉第一行 ```json / ```，剩下当 JSON
      const firstNewline = jsonStr.indexOf('\n')
      jsonStr = (firstNewline >= 0 ? jsonStr.slice(firstNewline + 1) : '').trim()
      // 若尾部恰好还有 ```，顺手去掉
      jsonStr = jsonStr.replace(/```$/g, '').trim()
    }

    // 3) 兜底：截取第一个 { 到最后一个 }（避免前后混入说明文本）
    const firstBrace = jsonStr.indexOf('{')
    const lastBrace = jsonStr.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      jsonStr = jsonStr.slice(firstBrace, lastBrace + 1)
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
  const { event, smartMoneySignal, bigPlayerSentiment, topValidation } = data
  let prompt = `## 比赛信息
- 比赛: ${event.title}
- 时间: ${event.time}
- 类型: ${event.sport_type}

## 聪明钱信号（第一层验证）
- 信号强度: ${smartMoneySignal.signalStrength.toUpperCase()}
- 主导方向: ${smartMoneySignal.dominantDirection || '无'}
- 共识度: ${(smartMoneySignal.consensusRatio * 100).toFixed(0)}%
- 持仓数量: ${smartMoneySignal.count}人
- 市场类型: ${smartMoneySignal.marketType}

## 大户情绪（第二层验证）
- 情绪强度: ${bigPlayerSentiment.hasSentiment ? '有情绪' : '无情绪'}
- 主导方向: ${bigPlayerSentiment.dominantDirection || '无'}
- 共识度: ${(bigPlayerSentiment.consensusRatio * 100).toFixed(0)}%
- 持仓数量: ${bigPlayerSentiment.count}人（前10名）
- 市场类型: ${bigPlayerSentiment.marketType}

### 大户情绪TOP10详情
${bigPlayerSentiment.top10.map(h => `${h.rank}. ${formatName(h.trader_name)} → ${h.direction} | $${formatAmount(h.current_value)} | Score: ${h.smart_score ?? '-'}`).join('\n')}

## TOP认定（第三层验证）
- 认定结果: ${topValidation.hasValidation ? '有认定' : '无认定'}
- 一致票数: ${topValidation.consistentCount}票
- 目标方向: ${topValidation.direction || '无'}

请分析以上数据，判断是否有值得下注的机会。`
  return prompt
}

/**
 * V2 专用 prompt：包含三层验证数据
 */
function buildV2Prompt(data: EventAnalysisData): string {
  const { event, smartMoneySignal, bigPlayerSentiment, topValidation } = data

  return `## 比赛信息
- 比赛: ${event.title}
- 时间: ${event.time}
- 类型: ${event.sport_type}

## 聪明钱信号（第一层验证）
- 信号强度: ${smartMoneySignal.signalStrength.toUpperCase()}
- 主导方向: ${smartMoneySignal.dominantDirection || '无'}
- 共识度: ${(smartMoneySignal.consensusRatio * 100).toFixed(0)}%
- 持仓数量: ${smartMoneySignal.count}人
- 市场类型: ${smartMoneySignal.marketType}

## 大户情绪（第二层验证）
- 情绪强度: ${bigPlayerSentiment.hasSentiment ? '有情绪' : '无情绪'}
- 主导方向: ${bigPlayerSentiment.dominantDirection || '无'}
- 共识度: ${(bigPlayerSentiment.consensusRatio * 100).toFixed(0)}%
- 持仓数量: ${bigPlayerSentiment.count}人（前10名）
- 市场类型: ${bigPlayerSentiment.marketType}

### 大户情绪TOP10详情
${bigPlayerSentiment.top10.map(h => `${h.rank}. ${formatName(h.trader_name)} → ${h.direction} | $${formatAmount(h.current_value)} | Score: ${h.smart_score ?? '-'}`).join('\n')}

## TOP认定（第三层验证）
- 认定结果: ${topValidation.hasValidation ? '有认定' : '无认定'}
- 一致票数: ${topValidation.consistentCount}票
- 目标方向: ${topValidation.direction || '无'}

请分析上述三层验证数据，判断是否推荐下注。`
}
