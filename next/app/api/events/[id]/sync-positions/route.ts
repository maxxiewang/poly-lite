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

async function fetchPositions(traderId: string, eventId: string) {
  const url = `https://data-api.polymarket.com/positions?sizeThreshold=1&limit=100&sortBy=TOKENS&sortDirection=DESC&user=${traderId}&eventId=${eventId}`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) {
      console.log(`[fetchPositions] positions接口返回错误状态码: ${res.status}`)
      return []
    }
    const data = await res.json()
    const positions = Array.isArray(data) ? data : []
    console.log(`[fetchPositions] Fetched >> ${positions.length} positions for trader ${traderId}`)
    return positions
  } catch (error) {
    console.error(`[fetchPositions] Error fetching positions for trader ${traderId}:`, error)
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

interface ArbitrageResult {
  arbitrage_intensity: number
  arbitrage_description: string
}

function detectArbitrage(positions: any[]): ArbitrageResult {
  if (!Array.isArray(positions) || positions.length === 0) {
    console.log(`[detectArbitrage] No positions`)
    return {
      arbitrage_intensity: 0,
      arbitrage_description: '正常'
    }
  }

  if (positions.length === 1) {
    return {
      arbitrage_intensity: 0,
      arbitrage_description: '正常'
    }
  }

  const markets: Record<string, { positions: any[]; title: string }> = {}

  for (const pos of positions) {
    if (!markets[pos.conditionId]) {
      markets[pos.conditionId] = { positions: [], title: pos.title }
    }
    markets[pos.conditionId].positions.push(pos)
  }

  console.log(`[detectArbitrage] Analyzed ${Object.keys(markets).length} markets`)

  const arbitrageMarkets: { title: string; count: number; outcomes: string[]; lockedValue: number }[] = []
  const multiMarketPositions: { title: string; outcomes: string[]; value: number }[] = []

  for (const id in markets) {
    const m = markets[id]

    if (m.positions.length >= 2) {
      const sortedPositions = m.positions.sort((a, b) => parseFloat(b.size) - parseFloat(a.size))
      const largest = sortedPositions[0]
      const secondLargest = sortedPositions[1]

      const sizeLargest = parseFloat(largest.size)
      const sizeSecond = parseFloat(secondLargest.size)

      const lockedValue = Math.min(sizeLargest, sizeSecond)
      const outcomes = m.positions.map(p => p.outcome || p.outcomeLabel || '').filter(Boolean)

      if (lockedValue > 2) {
        arbitrageMarkets.push({ title: m.title, count: m.positions.length, outcomes, lockedValue })
        console.log(`[detectArbitrage] Found arbitrage: ${m.title}, locked: $${lockedValue.toFixed(0)}, outcomes: ${outcomes.join(', ')}`)
      } else {
        const currentValue = m.positions.reduce((sum, p) => sum + parseFloat(p.currentValue || 0), 0)
        multiMarketPositions.push({ title: m.title, outcomes, value: currentValue })
        console.log(`[detectArbitrage] Multi-market no arbitrage: ${m.title}, locked: $${lockedValue.toFixed(0)}, outcomes: ${outcomes.join(', ')}`)
      }
    } else {
      const outcomes = m.positions.map(p => p.outcome || p.outcomeLabel || '').filter(Boolean)
      const currentValue = parseFloat(m.positions[0].currentValue || 0)
      multiMarketPositions.push({ title: m.title, outcomes, value: currentValue })
    }
  }

  let intensity = 0
  let description = '正常'

  if (arbitrageMarkets.length > 0) {
    intensity = Math.min(100, arbitrageMarkets.length * 20)
    const marketDetails = arbitrageMarkets.map(m => `${m.title}(${m.count}个持仓:${m.outcomes.join(',')},锁定$${m.lockedValue.toFixed(0)})`).join('; ')
    description = `套利: ${arbitrageMarkets.length}个市场 - ${marketDetails}`
  } else if (multiMarketPositions.length >= 2) {
    intensity = Math.min(100, multiMarketPositions.length * 5)
    const marketDetails = multiMarketPositions.map(m => `${m.title}(${m.outcomes.join(',')},$${m.value.toFixed(0)})`).join('; ')
    description = `多边: ${multiMarketPositions.length}个市场 - ${marketDetails}`
  }

  return {
    arbitrage_intensity: intensity,
    arbitrage_description: description
  }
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
    console.log(`[sync-positions] Processing top 30 holders, total unique traders: ${new Set(top30.map(h => h.proxyWallet)).size}`)

    const transformedPositions = []
    for (const holder of top30) {
      console.log(`[sync-positions] Processing holder: ${holder.proxyWallet}, current value: $${holder.currentValue.toFixed(2)}`)
      const positions = await fetchPositions(holder.proxyWallet, eventId)
      const arbitrageResult = detectArbitrage(positions)

      console.log(`[sync-positions] Arbitrage result for ${holder.proxyWallet}: intensity=${arbitrageResult.arbitrage_intensity}, description="${arbitrageResult.arbitrage_description}"`)

      transformedPositions.push({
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
        arbitrage_intensity: arbitrageResult.arbitrage_intensity,
        arbitrage_description: arbitrageResult.arbitrage_description,
        updated_at: now
      })
    }

    positionRepository.deleteEventPositions(eventId)
    console.log(`[sync-positions] About to save ${transformedPositions.length} positions`)
    console.log(`[sync-positions] Sample position:`, JSON.stringify(transformedPositions[0], null, 2))
    const savedCount = positionRepository.batchCreateOrUpdatePositions(transformedPositions)
    console.log(`[sync-positions] Saved ${savedCount} positions to database`)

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
