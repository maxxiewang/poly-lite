import { NextRequest, NextResponse } from 'next/server'

async function fetchWithRetry(url: string, maxRetries = 3): Promise<Response | null> {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'Accept': 'application/json' },
        next: { revalidate: 30 },
      })
      if (res.ok) return res
      if (i < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1)))
      }
    } catch (error) {
      console.error(`[API:Prices] Fetch attempt ${i + 1} failed:`, error)
      if (i < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1)))
      }
    }
  }
  return null
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: eventId } = await params
  try {
    const res = await fetchWithRetry(`https://gamma-api.polymarket.com/events/${eventId}`)
    if (!res) {
      return NextResponse.json({ error: 'Polymarket API 请求失败，请稍后重试' }, { status: 500 })
    }
    const data = await res.json()
    const markets = data.markets || []
    const mainMarket = markets.find((m: any) => m.sportsMarketType === 'moneyline') || markets[0]
    if (!mainMarket) {
      return NextResponse.json({ error: '未找到市场数据' }, { status: 404 })
    }
    let outcomes: string[] = []
    let prices: string[] = []
    try {
      outcomes = JSON.parse(mainMarket.outcomes || '[]')
      prices = JSON.parse(mainMarket.outcomePrices || '[]')
    } catch {
      outcomes = []
      prices = []
    }
    return NextResponse.json({
      eventId: data.id,
      title: data.title,
      slug: data.slug,
      ended: data.ended,
      live: data.live,
      score: data.score,
      period: data.period,
      market: {
        id: mainMarket.id,
        question: mainMarket.question,
        outcomes,
        prices,
        lastTradePrice: mainMarket.lastTradePrice,
        bestBid: mainMarket.bestBid,
        bestAsk: mainMarket.bestAsk,
        oneDayPriceChange: mainMarket.oneDayPriceChange,
        oneHourPriceChange: mainMarket.oneHourPriceChange,
      },
    })
  } catch (error: any) {
    console.error('[API:Prices] Error:', error.message)
    return NextResponse.json({ error: error.message || '获取价格失败' }, { status: 500 })
  }
}
