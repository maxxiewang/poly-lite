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

async function fetchTrades(traderId: string, eventId: string) {
  const allTrades = []
  const pageSize = 10000
  let offset = 0

  while (true) {
    const url = `https://data-api.polymarket.com/trades?limit=${pageSize}&offset=${offset}&takerOnly=false&eventId=${eventId}&user=${traderId}`

    let data = null
    let success = false

    for (let retry = 0; retry < 3; retry++) {
      try {
        const res = await fetch(url, { headers: { Accept: 'application/json' } })
        if (!res.ok) {
          console.log(`[fetchTrades] trades接口返回错误状态码: ${res.status} (重试 ${retry + 1}/3)`)
          if (retry < 2) {
            await new Promise(resolve => setTimeout(resolve, 1000))
            continue
          }
          break
        }
        data = await res.json()
        success = true
        break
      } catch (error) {
        console.error(`[fetchTrades Error] Error fetching trades for trader ${traderId} (重试 ${retry + 1}/3):`, error)
        if (retry < 2) {
          await new Promise(resolve => setTimeout(resolve, 1000))
          continue
        }
        break
      }
    }

    if (!success || !Array.isArray(data) || data.length === 0) {
      break
    }

    allTrades.push(...data)
    console.log(`[fetchTrades] 已获取 ${data.length} 条交易记录 (offset: ${offset})`)

    if (data.length < pageSize) {
      break
    }

    offset += pageSize
  }

  console.log(`[fetchTrades] 总共获取 ${allTrades.length} 条交易记录`)
  return allTrades
}

function analyzeTrades(trades: any[]) {
  const tradesByTitle: Record<string, {
    slug: string
    outcomes: Record<string, {
      buy: { count: number; volume: number; shares: number }
      sell: { count: number; volume: number; shares: number }
    }>
  }> = {}

  trades.forEach((t) => {
    const title = t.title || t.question || ''
    const outcome = t.outcome || t.outcomeLabel || ''
    const outcomeIndex = t.outcomeIndex ?? 0
    const slug = t.slug || ''

    if (!tradesByTitle[title]) {
      tradesByTitle[title] = { slug, outcomes: {} }
    }

    const key = `${outcome} (${outcomeIndex})`

    if (!tradesByTitle[title].outcomes[key]) {
      tradesByTitle[title].outcomes[key] = {
        buy: { count: 0, volume: 0, shares: 0 },
        sell: { count: 0, volume: 0, shares: 0 },
      }
    }

    const item = tradesByTitle[title].outcomes[key]
    const tradeVal = (t.size || 0) * (t.price || 0)

    if (t.side === 'BUY') {
      item.buy.count += 1
      item.buy.volume += tradeVal
      item.buy.shares += t.size || 0
    } else {
      item.sell.count += 1
      item.sell.volume += tradeVal
      item.sell.shares += t.size || 0
    }
  })

  return tradesByTitle
}
// 以比赛持仓为维度计算用户在该场次的套利分数
function calculateArbitrageScore(analysis: any, isSoccerEvent: boolean): number {
  let totalPositions = 0
  let arbitrageMarkets = 0
  let totalTradesCount = 0
  const slugPrefixGroups: Record<string, string[]> = {}

  for (const title in analysis) {
    const outcomes = analysis[title].outcomes
    const outcomeKeys = Object.keys(outcomes)
    const slug = analysis[title].slug

    for (const key of outcomeKeys) {
      const info = outcomes[key]
      const netShares = info.buy.shares - info.sell.shares

      if (netShares !== 0) {
        totalPositions++
      }

      totalTradesCount += info.buy.count + info.sell.count
    }

    if (outcomeKeys.length >= 2) {
      const hasMultiplePositions = outcomeKeys.filter(key => {
        const info = outcomes[key]
        const netShares = info.buy.shares - info.sell.shares
        return netShares !== 0
      }).length >= 2

      if (hasMultiplePositions) {
        arbitrageMarkets++
      }
    }

    if (isSoccerEvent && slug) {
      const slugParts = slug.split('-')
      if (slugParts.length >= 4) {
        const prefix = slugParts.slice(0, -1).join('-')
        if (!slugPrefixGroups[prefix]) {
          slugPrefixGroups[prefix] = []
        }
        slugPrefixGroups[prefix].push(title)
      }
    }
  }

  if (totalPositions <= 1) {
    return 0
  }

  if (arbitrageMarkets > 0) {
    return 30
  }

  if (isSoccerEvent) {
    for (const prefix in slugPrefixGroups) {
      const titles = slugPrefixGroups[prefix]
      if (titles.length === 3) {
        const netPositions = titles.map(title => {
          const outcomes = analysis[title].outcomes
          const outcomeKeys = Object.keys(outcomes)
          let netShares = 0
          for (const key of outcomeKeys) {
            const info = outcomes[key]
            netShares += info.buy.shares - info.sell.shares
          }
          return netShares
        })

        const allPositive = netPositions.every(pos => pos > 0)
        const allNegative = netPositions.every(pos => pos < 0)

        if (allPositive || allNegative) {
          return 20
        }
      }
    }
  }

  if (totalTradesCount > 50) {
    return 20
  }

  return 10
}

function generateTradeDescription(analysis: any): string {
  const lines: string[] = []

  for (const title in analysis) {
    const outcomes = analysis[title].outcomes
    const outcomeKeys = Object.keys(outcomes).sort()

    lines.push(`【${title}】`)
    lines.push(`  ┌────────────────────┬────────────────────────────────────────────────────┐`)

    for (let i = 0; i < outcomeKeys.length; i++) {
      const key = outcomeKeys[i]
      const info = outcomes[key]
      const netVol = info.buy.volume - info.sell.volume
      const netShares = info.buy.shares - info.sell.shares

      lines.push(
        `  │ ${key.padEnd(18)} │ BUY: ${info.buy.count.toString().padStart(2)}笔 $${info.buy.volume
          .toFixed(2)
          .padStart(10)} │ SELL: ${info.sell.count.toString().padStart(2)}笔 $${info.sell.volume
            .toFixed(2)
            .padStart(10)} │`
      )
      lines.push(
        `  │ ${' '.repeat(18)}│ 净额: $${netVol.toFixed(2).padStart(10)} 当前持仓: ${netShares
          .toFixed(0)
          .padStart(10)}份额 │`
      )

      if (i < outcomeKeys.length - 1) {
        lines.push(`  ├─────────────────────────────────────────────────────────────────────────┤`)
      } else {
        lines.push(`  └─────────────────────────────────────────────────────────────────────────┘`)
      }
    }
  }

  return lines.join('\n')
}


/**
 * GET /api/events/[id]/sync-positions?traderId=xxx
 * 查询单个交易者的最新持仓情况（不落表），前端中点击查询最新时调用
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const searchParams = request.nextUrl.searchParams
    const traderId = searchParams.get('traderId')

    if (!traderId) {
      return NextResponse.json(
        { error: '缺少 traderId 参数' },
        { status: 400 }
      )
    }

    console.log(`[Trader Analysis] 开始查询交易者 ${traderId} 在赛事 ${eventId} 的最新持仓情况`)

    const trades = await fetchTrades(traderId, eventId)

    if (trades.length === 0) {
      return NextResponse.json({
        success: true,
        traderId,
        eventId,
        arbitrage_intensity: 0,
        arbitrage_description: '暂无交易数据',
        trades_count: 0
      })
    }

    const analysis = analyzeTrades(trades)
    const arbitrageScore = calculateArbitrageScore(analysis, false)
    const description = generateTradeDescription(analysis)

    return NextResponse.json({
      success: true,
      traderId,
      eventId,
      arbitrage_intensity: arbitrageScore,
      arbitrage_description: description,
      trades_count: trades.length
    })
  } catch (error) {
    console.error('查询交易者最新持仓失败:', error)
    return NextResponse.json(
      {
        success: false,
        error: '查询交易者最新持仓失败',
        details: String(error)
      },
      { status: 500 }
    )
  }
}

/**
 * POST /api/events/[id]/sync-positions
 * 同步比赛的持仓数据（使用官方 API）
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const now = new Date().toISOString()

    const event = eventRepository.getEventById(eventId)
    const isSoccerEvent = event?.tags?.toLowerCase().includes('soccer') || false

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
    const transformedPositions = []
    for (const holder of top30) {
      const trades = await fetchTrades(holder.proxyWallet, eventId)
      const analysis = analyzeTrades(trades)
      const tradeDescription = generateTradeDescription(analysis)
      const arbitrageScore = calculateArbitrageScore(analysis, isSoccerEvent)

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
        arbitrage_intensity: arbitrageScore,
        arbitrage_description: tradeDescription,
        updated_at: now
      })
    }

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
