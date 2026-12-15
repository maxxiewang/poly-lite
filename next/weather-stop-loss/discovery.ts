import { marketTradingAssets } from '../scripts/polymarket-market-protocol.mjs'
import { fetchCurrentPolymarketPositions, type PolymarketCurrentPosition } from '../services/polymarket/current-positions-client'
import type { Breach } from './breach'
import { weatherYes } from './logic'
import { stopErrorDetails } from './diagnostics'

export type DiscoveryProgress = { stage:string; token?:string; count?:number }
export type DiscoveryDependencies = {
  positions(wallet:string):Promise<PolymarketCurrentPosition[]>
  market(conditionId:string):Promise<unknown>
  managed(token:string):boolean
  breach?(token:string,label:string,rules:string):Promise<Breach|null>
}
export const publicDiscovery: DiscoveryDependencies = {
  positions:wallet => fetchCurrentPolymarketPositions(wallet),
  market:async conditionId => {
    const r = await fetch(`https://gamma-api.polymarket.com/markets?condition_ids=${encodeURIComponent(conditionId)}`,{ cache:'no-store',signal:AbortSignal.timeout(3000) })
    if (!r.ok) throw Object.assign(new Error(`http_${r.status}`),{ status:r.status })
    return r.json()
  },
  managed:() => false,
}
export class DiscoveryFailure extends Error {
  constructor(readonly context:DiscoveryProgress,readonly details:ReturnType<typeof stopErrorDetails>) { super('stop_discovery_failed') }
}
export async function discoverStopPositions(wallet:string,deps:DiscoveryDependencies,progress:(p:DiscoveryProgress)=>void = () => {}) {
  let context:DiscoveryProgress = { stage:'positions_api' }
  const step = (p:DiscoveryProgress) => { context=p;progress(p) }
  try {
    step(context)
    const positions = await deps.positions(wallet)
    step({ stage:'positions_received',count:positions.length })
    const candidates=positions.filter(weatherYes)
    step({ stage:'weather_yes_filtered',count:candidates.length })
    const selected:{ token:string;conditionId:string;title:string;size:number;breach?:Breach }[]=[]
    for (const p of candidates) {
      step({ stage:'manual_control_lookup',token:p.asset })
      if (deps.managed(p.asset)) continue
      step({ stage:'gamma_market_lookup',token:p.asset })
      const result=await deps.market(p.conditionId)
      step({ stage:'market_identity_validation',token:p.asset })
      if (!Array.isArray(result) || result.length!==1) throw new Error('market_identity_missing')
      const m=result[0]
      if (m?.conditionId!==p.conditionId || m?.slug!==p.slug) throw new Error('market_identity_mismatch')
      const { ids: tokens } = marketTradingAssets(m)
      const outcomes=typeof m?.outcomes==='string'?JSON.parse(m.outcomes):m?.outcomes
      if (!Array.isArray(outcomes) || tokens.length !== outcomes.length
        || !outcomes.every(o=>typeof o==='string') || tokens[outcomes.findIndex((o:string)=>o.toLowerCase()==='yes')]!==p.asset) throw new Error('market_identity_mismatch')
      if (m.closed===true || m.active!==true || m.acceptingOrders!==true) continue
      const breach = typeof m.groupItemTitle==='string' && typeof m.description==='string'
        ? await deps.breach?.(p.asset,m.groupItemTitle,m.description) : null
      selected.push({ token:p.asset,conditionId:p.conditionId,title:p.title,size:p.size,...(breach ? {breach} : {}) })
    }
    step({ stage:'discovery_complete',count:selected.length })
    return selected
  } catch(error) { throw new DiscoveryFailure(context,stopErrorDetails(error)) }
}
