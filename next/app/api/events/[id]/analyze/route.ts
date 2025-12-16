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

// GET: 从数据库读取历史分析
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
    // 返回最新一条
    const latest = logs[0]
    return NextResponse.json({
      exists: true,
      result: {
        recommend: latest.recommend === 1,
        direction: latest.direction,
        confidence: latest.confidence,
        market_type: latest.market_type,
        analysis_summary: latest.analysis_summary,
        risk_warning: latest.risk_warning,
      },
      created_at: latest.created_at,
      duration_ms: latest.duration_ms,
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
      if (data.top20.holders.length < 10) {
        return NextResponse.json({
          error: '持仓数据不足，请先同步数据',
          holdersCount: data.top20.holders.length
        }, { status: 400 })
      }
      const result = await analyzeEvent(data)
      return NextResponse.json({
        success: true,
        result,
        input: {
          event: data.event,
          top20Summary: {
            total: data.top20.holders.length,
            top3: data.top20.top3.map(h => ({
              name: h.trader_name,
              direction: h.direction,
              invested: h.invested_usd,
              roi: h.roi,
              score: h.smart_score,
            })),
            masterCount: data.top20.masterCount,
            proCount: data.top20.proCount,
          },
          radarSignals: data.radar.signalCount,
        }
      })
    }
    // 准备数据
    const data = await prepareEventData(event)
    if (data.top20.holders.length < 3) {
      return NextResponse.json({
        error: '持仓数据不足，请先同步数据',
        holdersCount: data.top20.holders.length
      }, { status: 400 })
    }
    // 调用 LLM 分析
    const result = await analyzeEvent(data)
    return NextResponse.json({
      success: true,
      result,
      input: {
        event: data.event,
        top20Summary: {
          total: data.top20.holders.length,
          top3: data.top20.top3.map(h => ({
            name: h.trader_name,
            direction: h.direction,
            invested: h.invested_usd,
            roi: h.roi,
            score: h.smart_score,
          })),
          masterCount: data.top20.masterCount,
          proCount: data.top20.proCount,
        },
        radarSignals: data.radar.signalCount,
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
