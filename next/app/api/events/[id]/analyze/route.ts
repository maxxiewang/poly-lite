/**
 * AI 分析 API
 * GET /api/events/[id]/analyze - 从数据库读取历史分析
 * POST /api/events/[id]/analyze - 调用 LLM 分析（会保存到数据库）
 */
import { NextRequest, NextResponse } from 'next/server'
import { prepareEventData } from '@/agent/data/data-preparer'
import { analyzeEvent } from '@/agent/llm/analyzer'
import { getCandidateEvents } from '@/agent/data/candidate-filter'
import { llmLogRepository } from '@/database/repositories/llm-log-repository'
import type { CandidateEvent } from '@/agent/schemas'

// GET: 从数据库读取历史分析（返回所有模型的最新结果）
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: eventId } = await params
  try {
    const logs = llmLogRepository.getByEventId(eventId)
    if (logs.length === 0) {
      return NextResponse.json({ exists: false, message: '暂无历史分析' })
    }
    // 按模型分组，每个模型取最新一条
    const modelResults = new Map<string, typeof logs[0]>()
    for (const log of logs) {
      const modelName = log.model_name || 'unknown'
      if (!modelResults.has(modelName)) {
        modelResults.set(modelName, log)
      }
    }
    // 转换为数组
    const results = Array.from(modelResults.entries()).map(([modelName, log]) => ({
      model_name: modelName,
      recommend: log.recommend === 1,
      direction: log.direction,
      confidence: log.confidence,
      market_type: log.market_type,
      analysis_summary: log.analysis_summary,
      risk_warning: log.risk_warning,
      created_at: log.created_at,
      duration_ms: log.duration_ms,
    }))
    // 兼容旧格式：result 取第一个
    const first = results[0]
    return NextResponse.json({
      exists: true,
      result: {
        recommend: first.recommend,
        direction: first.direction,
        confidence: first.confidence,
        market_type: first.market_type,
        analysis_summary: first.analysis_summary,
        risk_warning: first.risk_warning,
      },
      results,  // 所有模型的结果
      created_at: first.created_at,
      duration_ms: first.duration_ms,
    })
  } catch (error) {
    console.error('[AI Analyze GET] 读取失败:', error)
    return NextResponse.json({ error: '读取失败' }, { status: 500 })
  }
}

// POST: 调用 LLM 分析
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: eventId } = await params
  try {
    // 获取候选事件列表，找到对应的事件
    const candidates = await getCandidateEvents()
    const event = candidates.find(e => e.event_id === eventId)
    if (!event) {
      // 如果不在候选列表中，构造一个基础的 CandidateEvent
      const { eventRepository } = await import('@/database/repositories/event-repository')
      const dbEvent = await eventRepository.getEventById(eventId)
      if (!dbEvent) {
        return NextResponse.json({ error: '赛事不存在' }, { status: 404 })
      }
      const candidateEvent: CandidateEvent = {
        event_id: dbEvent.event_id,
        title: dbEvent.title,
        enddate: dbEvent.enddate || '',
        tags: dbEvent.tags || '',
        volume: dbEvent.volume || 0,
        sport_type: dbEvent.sport_type || null,
      }
      // 准备数据并分析
      const data = await prepareEventData(candidateEvent)
      if (data.bigPlayerSentiment.top10.length < 10) {
        return NextResponse.json({
          error: '持仓数据不足，请先同步数据',
          holdersCount: data.bigPlayerSentiment.top10.length
        }, { status: 400 })
      }
      const result = await analyzeEvent(data)
      return NextResponse.json({
        success: true,
        result,
        input: {
          event: data.event,
          smartMoneySignal: {
            hasSignal: data.smartMoneySignal.hasSignal,
            signalStrength: data.smartMoneySignal.signalStrength,
            dominantDirection: data.smartMoneySignal.dominantDirection,
            consensusRatio: data.smartMoneySignal.consensusRatio,
            count: data.smartMoneySignal.count,
            marketType: data.smartMoneySignal.marketType,
          },
          bigPlayerSentiment: {
            hasSentiment: data.bigPlayerSentiment.hasSentiment,
            dominantDirection: data.bigPlayerSentiment.dominantDirection,
            consensusRatio: data.bigPlayerSentiment.consensusRatio,
            count: data.bigPlayerSentiment.count,
            marketType: data.bigPlayerSentiment.marketType,
          },
          topValidation: {
            hasValidation: data.topValidation.hasValidation,
            consistentCount: data.topValidation.consistentCount,
            direction: data.topValidation.direction,
          },
        }
      })
    }
    // 准备数据
    const data = await prepareEventData(event)
    if (data.bigPlayerSentiment.top10.length < 3) {
      return NextResponse.json({
        error: '持仓数据不足，请先同步数据',
        holdersCount: data.bigPlayerSentiment.top10.length
      }, { status: 400 })
    }
    // 调用 LLM 分析
    const result = await analyzeEvent(data)
    return NextResponse.json({
      success: true,
      result,
      input: {
        event: data.event,
        smartMoneySignal: {
          hasSignal: data.smartMoneySignal.hasSignal,
          signalStrength: data.smartMoneySignal.signalStrength,
          dominantDirection: data.smartMoneySignal.dominantDirection,
          consensusRatio: data.smartMoneySignal.consensusRatio,
          count: data.smartMoneySignal.count,
          marketType: data.smartMoneySignal.marketType,
        },
        bigPlayerSentiment: {
          hasSentiment: data.bigPlayerSentiment.hasSentiment,
          dominantDirection: data.bigPlayerSentiment.dominantDirection,
          consensusRatio: data.bigPlayerSentiment.consensusRatio,
          count: data.bigPlayerSentiment.count,
          marketType: data.bigPlayerSentiment.marketType,
        },
        topValidation: {
          hasValidation: data.topValidation.hasValidation,
          consistentCount: data.topValidation.consistentCount,
          direction: data.topValidation.direction,
        },
      }
    })
  } catch (error) {
    console.error('[AI Analyze] 分析失败:', error)
    return NextResponse.json({
      error: '分析失败',
      message: error instanceof Error ? error.message : '未知错误'
    }, { status: 500 })
  }
}
