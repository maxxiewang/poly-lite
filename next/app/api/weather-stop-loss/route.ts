import { NextResponse } from 'next/server'
import { stopStore } from '../../../weather-stop-loss/store'
import { STOP_PRICE } from '../../../weather-stop-loss/logic'
import { stopConfig } from '../../../weather-stop-loss/config'
export const dynamic = 'force-dynamic'
export async function GET() {
  try {
    const { wallet,enabled,exitPercent } = stopConfig()
    const store = stopStore()
    return NextResponse.json({ enabled,exitPercent,thresholdCents:STOP_PRICE*100,thresholdSide:'ask',sellFloor:'current_best_bid',scope:'current_weather_yes',
      initialized:store.initialized(wallet),health:store.health(wallet),
      events:store.db.prepare('SELECT id,at,token,event,details FROM weather_stop_events WHERE wallet=? ORDER BY id DESC LIMIT 50').all(wallet),positions:store.positions(wallet).map(p => ({
        token:p.token,title:p.title,initialShares:p.initial,remainingShares:p.remaining,state:p.state,
        review:store.review(wallet,p.token),orderId:p.order_id,note:p.note,updatedAt:p.updated_at,
      })) })
  } catch { return NextResponse.json({ error:'stop_status_unavailable' },{ status:503 }) }
}
