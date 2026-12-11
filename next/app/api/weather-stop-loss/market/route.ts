import { NextResponse } from 'next/server'
import { marketTradingAssets } from '../../../../scripts/polymarket-market-protocol.mjs'
import { stopConfig } from '../../../../weather-stop-loss/config'
import { stopStore } from '../../../../weather-stop-loss/store'

export const dynamic = 'force-dynamic'

// Only old, removed positions lack a recorded name. Keep their public metadata lookup
// independent of the live status response and never forward wallet or order information.
type MarketInfo = { title: string; slug?: string }
async function lookup(token: string): Promise<MarketInfo | null> {
  const signal = AbortSignal.timeout(5000)
  const ref = await fetch('https://clob.polymarket.com/markets-by-token/' + token, { signal, cache:'no-store' })
  if (!ref.ok) return null
  const { condition_id: condition } = await ref.json()
  if (typeof condition !== 'string' || !/^0x[a-f0-9]{64}$/i.test(condition)) return null
  // Gamma defaults to open markets, even when querying a specific condition.
  const response = await fetch('https://gamma-api.polymarket.com/markets?condition_ids=' + condition + '&closed=any', { signal, cache:'no-store' })
  if (!response.ok) return null
  const markets = await response.json()
  if (!Array.isArray(markets) || markets.length !== 1 || markets[0]?.conditionId !== condition) return null
  const market = markets[0]
  const { ids } = marketTradingAssets(market)
  const outcomes = typeof market.outcomes === 'string' ? JSON.parse(market.outcomes) : market.outcomes
  const index = ids.indexOf(token)
  if (index < 0 || !Array.isArray(outcomes) || outcomes[index]?.toLowerCase() !== 'yes') return null
  const title = typeof market.question === 'string' ? market.question.trim() : ''
  return title ? { title, slug: typeof market.slug === 'string' ? market.slug : undefined } : null
}

const cache = new Map<string, { until: number; info: Promise<MarketInfo | null> }>()
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token') ?? ''
  if (!/^[1-9]\d{0,77}$/.test(token)) return NextResponse.json({ title:null },{ status:400 })
  try {
    const { wallet } = stopConfig()
    const known = stopStore().db.prepare(`SELECT 1 FROM (
      SELECT token FROM weather_stop_events WHERE wallet=? ORDER BY id DESC LIMIT 50
    ) WHERE token=?`).get(wallet,token)
    if (!known) return NextResponse.json({ title:null },{ status:404 })
    let item = cache.get(token)
    if (!item || item.until <= Date.now()) {
      if (cache.size >= 256) cache.delete(cache.keys().next().value!)
      item = { until:Date.now()+300000, info:lookup(token).catch(()=>null) }
      cache.set(token,item)
    }
    const info = await item.info
    if (info) item.until = Date.now()+86400000
    return NextResponse.json(info ?? {title:null})
  } catch { return NextResponse.json({ title:null },{ status:503 }) }
}
