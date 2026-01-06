import { NextRequest, NextResponse } from 'next/server'
import { positionRepository } from '@/database/repositories/position-repository'
import { eventRepository } from '@/database/repositories/event-repository'
import { checkpoint } from '@/database/db'

async function fetchMarkets(eventId: string) {
  const url = `https://gamma-api.polymarket.com/events/${eventId}`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = await res.json()
    return data.markets || []
  } catch {
    return []
  }
}

async function fetchHolders(conditionId: string, limit: number) {
  const url = `https://data-api.polymarket.com/holders?limit=${limit}&market=${conditionId}`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

function parseOutcomes(outcomes: any): string[] {
  if (Array.isArray(outcomes)) return outcomes
  if (typeof outcomes === 'string') {
    try {
      return JSON.parse(outcomes)
    } catch { }
  }
  return []
}

function parseOutcomePrices(prices: any): number[] {
  if (Array.isArray(prices)) return prices.map((p: any) => parseFloat(p))
  if (typeof prices === 'string') {
    try {
      return JSON.parse(prices).map((p: any) => parseFloat(p))
    } catch { }
  }
  return []
}

/**
 * POST /api/events/[id]/sync-positions
 * 同步比赛的持仓数据（使用官方 API）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const now = new Date().toISOString()

    const markets = await fetchMarkets(eventId)
    if (!Array.isArray(markets) || markets.length === 0) {
      return NextResponse.json({
        message: `事件 ${eventId} 无子市场或未获取到数据`,
        fetched: 0,
        saved: 0,
        source: 'official'
      })
    }

    const top5Markets = markets.sort((a, b) => (parseFloat(b.volume) || 0) - (parseFloat(a.volume) || 0)).slice(0, 5)

    const allHolders = []
    for (const m of top5Markets) {
      const title = m.title || m.question || ''
      const conditionId = m.conditionId || m.condition_id || m.ctfId || m.negRiskMarketID || ''
      if (!conditionId) continue

      const outcomes = parseOutcomes(m.outcomes)
      const outcomePrices = parseOutcomePrices(m.outcomePrices)

      const holdersGroups = await fetchHolders(conditionId, 20)

      for (const g of holdersGroups) {
        const hs = Array.isArray(g.holders) ? g.holders : []
        for (const h of hs) {
          const outcomeIndex = typeof h.outcomeIndex === 'number' ? h.outcomeIndex : 0
          const name = h.name || h.proxyWallet || ''
          const price = outcomePrices[outcomeIndex] || 0
          const currentValue = (h.amount || 0) * price
          const outcomeLabel = Array.isArray(outcomes) && outcomes[outcomeIndex] ? outcomes[outcomeIndex] : `outcome${outcomeIndex}`
          let question = outcomeLabel
          if (m.groupItemTitle) {
            let groupTitle = m.groupItemTitle
            if (groupTitle.startsWith('Draw')) {
              groupTitle = 'Draw'
            }
            question = `${groupTitle} - ${outcomeLabel}`
          }
          allHolders.push({
            proxyWallet: h.proxyWallet,
            name,
            amount: h.amount || 0,
            outcomeIndex,
            outcomeLabel,
            price,
            currentValue,
            marketTitle: title,
            conditionId,
            question,
          })
        }
      }
    }

    const top30 = allHolders.sort((a, b) => b.currentValue - a.currentValue).slice(0, 30)
    const transformedPositions = top30.map(holder => ({
      event_id: eventId,
      trader_id: holder.proxyWallet,
      trader_name: holder.name,
      trader_tags: '',
      question: holder.question,
      current_shares: holder.amount,
      current_value: Math.floor(holder.currentValue),
      invested_usd: 0,
      unrealized_gain_usd: 0,
      realized_gain_usd: 0,
      overall_gain_usd: 0,
      updated_at: now
    }))

    positionRepository.deleteEventPositions(eventId)
    const savedCount = positionRepository.batchCreateOrUpdatePositions(transformedPositions)

    eventRepository.updateSyncTime(eventId)
    checkpoint()

    return NextResponse.json({
      message: `成功同步 ${savedCount} 条持仓数据`,
      fetched: allHolders.length,
      saved: savedCount,
      source: 'official'
    })
  } catch (error) {
    console.error('同步持仓失败:', error)
    return NextResponse.json(
      { error: '同步持仓失败', details: String(error) },
      { status: 500 }
    )
  }
}
