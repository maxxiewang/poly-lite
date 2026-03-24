/**
 * 持仓共识检查器
 * 使用LLM判断聪明钱持仓的方向是否一致
 */
import OpenAI from 'openai'
import { agentConfig } from '../config'
import { llmLogRepository } from '@/database/repositories/llm-log-repository'
import { smartMoneyPositionRepository } from '@/database/repositories/smart-money-position-repository'

// 复用现有的MiniMax配置
function getProvider() {
  const { MINIMAX } = agentConfig.llm
  if (!MINIMAX.apiKey || !MINIMAX.model) {
    throw new Error('MiniMax LLM 未配置')
  }
  
  return {
    name: MINIMAX.name,
    client: new OpenAI({ apiKey: MINIMAX.apiKey, baseURL: MINIMAX.baseURL }),
    model: MINIMAX.model,
    reasoning: MINIMAX.reasoning ?? true,
  }
}

export interface ConsensusCheckResult {
  hasConsensus: boolean
  consensusDirection?: string
  confidence?: number
  reasoning?: string
  success: boolean
  error?: string
  durationMs: number
}

export async function checkConsensus(
  eventId: string,
  eventTitle: string
): Promise<ConsensusCheckResult> {
  const startTime = Date.now()
  
  try {
    const positions = smartMoneyPositionRepository.getByEventId(eventId)
    
    if (positions.length === 0) {
      return {
        hasConsensus: false,
        success: true,
        durationMs: Date.now() - startTime,
        reasoning: '无聪明钱持仓',
      }
    }
    
    const prompt = buildConsensusPrompt(positions, eventTitle)
    const provider = getProvider()
    
    const requestParams: any = {
      model: provider.model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
    }
    
    if (provider.reasoning) {
      requestParams.reasoning = { enabled: true }
    }
    
    const completion = await provider.client.chat.completions.create(requestParams)
    const response = completion.choices[0]?.message?.content || ''
    const durationMs = Date.now() - startTime
    
    const result = parseConsensusResult(response)
    
    // 保存日志
    try {
      llmLogRepository.save({
        event_id: eventId,
        event_title: eventTitle,
        system_prompt: SYSTEM_PROMPT,
        user_prompt: prompt,
        response: response,
        parsed_result: JSON.stringify(result),
        recommend: result.hasConsensus ? 1 : 0,
        direction: result.consensusDirection || null,
        market_type: null,
        confidence: result.confidence || 0,
        analysis_summary: result.reasoning || '',
        risk_warning: null,
        duration_ms: durationMs,
        model_name: `${provider.name}-consensus`,
      })
    } catch (logError) {
      console.error('[ConsensusChecker] 保存日志失败:', logError)
    }
    
    return {
      ...result,
      success: true,
      durationMs,
    }
    
  } catch (error) {
    const durationMs = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : '未知错误'
    
    console.error(`[ConsensusChecker] 检查失败 [${eventId}]:`, errorMessage)
    
    try {
      llmLogRepository.save({
        event_id: eventId,
        event_title: eventTitle,
        system_prompt: SYSTEM_PROMPT,
        user_prompt: '',
        response: '',
        parsed_result: JSON.stringify({ error: errorMessage }),
        recommend: 0,
        direction: null,
        market_type: null,
        confidence: 0,
        analysis_summary: `共识检查失败: ${errorMessage}`,
        risk_warning: null,
        duration_ms: durationMs,
        model_name: 'MiniMax-consensus-error',
      })
    } catch {}
    
    return {
      hasConsensus: false,
      success: false,
      error: errorMessage,
      durationMs,
    }
  }
}

const SYSTEM_PROMPT = `You are a sports betting analyst specializing in interpreting Polymarket positions.

Your task: Analyze if a list of positions have a CONSENSUS direction (all supporting the same outcome).

Important rules for Polymarket positions:
1. Same question + Same outcome = Consensus
2. Different questions may still have consensus if they support the same result
3. Different questions with conflicting outcomes = No consensus
4. Handicap markets support the team mentioned
5. Game winners support the specified team

Output format (JSON only):
{
  "hasConsensus": boolean,
  "consensusDirection": "description or null",
  "confidence": 0-100,
  "reasoning": "brief explanation"
}`

function buildConsensusPrompt(
  positions: Array<{
    title?: string | null
    outcome?: string | null
    current_value: number
    trader_id: string
  }>,
  eventTitle: string
): string {
  const positionsText = positions
    .map((p, i) => {
      const title = p.title || 'N/A'
      const outcome = p.outcome || 'N/A'
      const value = p.current_value
      return `${i + 1}. ${title} (${outcome}) - $${value.toLocaleString()}`
    })
    .join('\n')
  
  return `Event: ${eventTitle}\n\nPositions (${positions.length} total):\n${positionsText}\n\nAnalyze: Do these positions have a consensus direction?\n\nRespond with JSON only.`
}

function parseConsensusResult(content: string): Omit<ConsensusCheckResult, 'success' | 'durationMs' | 'error'> {
  try {
    let jsonStr = content.trim()
    
    const fenced = jsonStr.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
    if (fenced?.[1]) {
      jsonStr = fenced[1].trim()
    }
    
    const firstBrace = jsonStr.indexOf('{')
    const lastBrace = jsonStr.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      jsonStr = jsonStr.slice(firstBrace, lastBrace + 1)
    }
    
    const parsed = JSON.parse(jsonStr)
    
    return {
      hasConsensus: parsed.hasConsensus === true,
      consensusDirection: parsed.consensusDirection || undefined,
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : undefined,
      reasoning: parsed.reasoning || undefined,
    }
  } catch (error) {
    console.error('[ConsensusChecker] JSON解析失败:', error, '原始内容:', content)
    return {
      hasConsensus: false,
      reasoning: '解析LLM响应失败',
    }
  }
}
