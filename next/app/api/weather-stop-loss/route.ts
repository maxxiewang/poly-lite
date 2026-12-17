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

export async function POST(request:Request) {
  const site = request.headers.get('sec-fetch-site')
  const origin = request.headers.get('origin')
  const sameSite = site ? site === 'same-origin' : !!origin && URL.canParse(origin) && new URL(origin).host === request.headers.get('host')
  if (request.headers.get('x-stop-action') !== 'end-review' || !sameSite) {
    return NextResponse.json({error:'forbidden'},{status:403})
  }
  const body = await request.json().catch(()=>null)
  if (typeof body?.token !== 'string' || !/^\d{1,78}$/.test(body.token) || !Number.isSafeInteger(body.updatedAt)) {
    return NextResponse.json({error:'invalid_position'},{status:400})
  }
  try {
    const {wallet} = stopConfig()
    if (!stopStore().endReview(wallet,body.token,body.updatedAt)) {
      return NextResponse.json({error:'position_unavailable'},{status:409})
    }
    return NextResponse.json({ok:true})
  } catch { return NextResponse.json({error:'stop_unavailable'},{status:503}) }
}
