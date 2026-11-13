import { NextResponse } from 'next/server'
import { stopStore } from '../../../weather-stop-loss/store'
import { stopConfig } from '../../../weather-stop-loss/config'
export const dynamic = 'force-dynamic'
export async function GET() {
  try {
    const { wallet,enabled } = stopConfig()
    const store = stopStore()
    return NextResponse.json({ enabled,thresholdCents:30,sellFloor:'market_tick',scope:'initial_weather_yes_snapshot',
      initialized:store.initialized(wallet),health:store.health(wallet),
      events:store.db.prepare('SELECT at,token,event,details FROM weather_stop_events WHERE wallet=? ORDER BY id DESC LIMIT 50').all(wallet),positions:store.positions(wallet).map(p => ({
        token:p.token,title:p.title,initialShares:p.initial,remainingShares:p.remaining,state:p.state,
        orderId:p.order_id,note:p.note,updatedAt:p.updated_at,
      })) })
  } catch { return NextResponse.json({ error:'stop_status_unavailable' },{ status:503 }) }
}
