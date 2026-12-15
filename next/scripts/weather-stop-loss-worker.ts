import Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { root as dshDirectory } from '../weather-analysts/files'
import { normalizeConfirmedMatchedShares } from './polymarket-order-utils.mjs'
import { startStopHeartbeat } from '../weather-stop-loss/heartbeat'
import { claimStopProcess } from '../weather-stop-loss/process-lock'
import { readBreach } from '../weather-stop-loss/market'
import { StopChannel } from '../weather-stop-loss/channel'
import { assess } from '../weather-stop-loss/review'
import { StopEngine } from '../weather-stop-loss/engine'
import { stopStore } from '../weather-stop-loss/store'
import { stopConfig } from '../weather-stop-loss/config'
import { parseBook } from '../weather-stop-loss/logic'
import { discoverStopPositions, DiscoveryFailure, publicDiscovery } from '../weather-stop-loss/discovery'
import { stopErrorDetails } from '../weather-stop-loss/diagnostics'
import { auditPolymarketToken, cancelPolymarketOrder, fetchPolymarketTokenBalance, placeWeatherStopSell, reconcilePolymarketOrder } from '../services/polymarket/fak-order-client'
import { entryGtdOrderIds } from '../weather-entry/journal'
import { manualTradingControlRepository } from '../database/repositories/manual-trading-control-repository'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve,ms))
const log = (event: string, fields: Record<string,unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(),service: 'weather-stop-loss',event,...fields }))
async function json(url: string) {
  const r = await fetch(url,{ cache: 'no-store',signal: AbortSignal.timeout(3000) })
  if (!r.ok) throw Object.assign(new Error(`http_${r.status}`),{ status:r.status })
  return r.json()
}
async function main() {
  const { wallet,enabled,exitPercent } = stopConfig()
  if (!enabled) { log('disabled'); setInterval(() => log('disabled'),60000); return }
  const store = stopStore()
  claimStopProcess(store.db,wallet)
  let running = true
  process.once('SIGTERM',() => { running = false })
  process.once('SIGINT',() => { running = false })
  const deps: import('../weather-stop-loss/engine').StopDependencies = {
    book: async token => parseBook(await json(`https://clob.polymarket.com/book?token_id=${encodeURIComponent(token)}`),token),
    balance: async token => {
      const r = await fetchPolymarketTokenBalance(token) as { shares?: number }
      if (typeof r.shares !== 'number') throw new Error('invalid_balance')
      return r.shares
    },
    openOrders: async token => {
      const read = async () => {
        const r = await auditPolymarketToken({ tokenId: token }) as { openOrders?: Array<{ id?: string }> }
        if (!Array.isArray(r.openOrders)) throw new Error('invalid_open_orders')
        return r.openOrders
      }
      const orders = await read()
      const owned = entryGtdOrderIds(store.db, token).filter(id => orders.some(order => order?.id === id))
      const dshLedger = path.join(dshDirectory,'entry-orders.sqlite')
      if (existsSync(dshLedger)) {
        const dsh = new Database(dshLedger,{ readonly:true,fileMustExist:true })
        try { owned.push(...entryGtdOrderIds(dsh,token).filter(id => orders.some(order => order.id === id))) }
        finally { dsh.close() }
      }
      if (!owned.length) return orders
      for (const orderId of Array.from(new Set(owned))) {
        await cancelPolymarketOrder({ orderId })
        log('entry_gtd_cancel_requested', { token, orderId })
      }
      return read()
    },
    sell: (tokenId,shares,minPrice,attempt) => placeWeatherStopSell({ tokenId,shares,minPrice },attempt),
    reconcile: async (tokenId,orderId,requestedShares) => {
      const r = await reconcilePolymarketOrder({ tokenId,orderId,requestedShares,attempts: 1 }) as { terminal?: boolean; order?: { id?:string; asset_id?:string; size_matched?:string; original_size?:string }; isOpen?: boolean }
      const order = r.order
      const matched = order?.id === orderId && order.asset_id === tokenId && order.size_matched?.trim()
        ? normalizeConfirmedMatchedShares(order.size_matched,requestedShares,order.original_size) : null
      return {terminal:r.terminal===true && r.isOpen===false,filled:matched}
    },
    blocked: token => manualTradingControlRepository.isAssetManaged(token),
  }
  const engine = new StopEngine(store,deps)
  const channel = new StopChannel(store,exitPercent,{...deps,decide:assess})
  const busy = new Set<string>(), nextCheck = new Map<string,number>()
  const check = (token: string) => {
    if (!running || busy.size >= 4 || busy.has(token) || Date.now() < (nextCheck.get(token) ?? 0)) return
    busy.add(token)
    const position = store.get(wallet,token)!
    const review = ['watching','paused','reviewing','sizing'].includes(position.state)
    const task = async () => {
      if (review) await channel.step(position)
      if (!review || store.get(wallet,token)?.state==='exiting') await engine.step(wallet,token)
    }
    void task().catch(error => {
      log('position_check_failed',{ token,...stopErrorDetails(error) })
      nextCheck.set(token,Date.now()+(review ? 30000 : 5000))
    }).finally(() => {
      busy.delete(token)
      const current = store.get(wallet,token)
      const delay = current?.state === 'paused' ? 60000 : current?.note === 'order_rejected' ? 15000 : 2000
      nextCheck.set(token,Math.max(nextCheck.get(token) ?? 0,Date.now()+delay))
    })
  }
  let refreshAt=0, refreshed=false, discoveryOK=false
  let phase = 'discovering'
  const writeHeartbeat = () => {
    store.heartbeat(wallet,{ phase,inFlight:busy.size })
    log('heartbeat',{ phase,exitPercent,inFlight:busy.size })
  }
  const stopHeartbeat = startStopHeartbeat(writeHeartbeat)
  const sample = () => channel.sample((token,error) => log('stop_sample_failed',{token,...stopErrorDetails(error)}))
  const sampling = setInterval(sample,2500)
  while (running) {
    const now=Date.now()
    if (now>=refreshAt) {
      phase='discovering'
      try {
        const selected=await discoverStopPositions(wallet,{ ...publicDiscovery,managed:deps.blocked,breach:readBreach })
        store.sync(wallet,selected)
        channel.sync(store.positions(wallet))
        sample()
        refreshed=true
        discoveryOK=true
        phase='monitoring'
      } catch (error) {
        discoveryOK=false
        phase='initialization_failed'
        log('discovery_failed',error instanceof DiscoveryFailure ? {...error.context,...error.details} : stopErrorDetails(error))
      }
      writeHeartbeat()
      refreshAt=Date.now()+(discoveryOK?60000:10000)
    }
    for (const p of store.positions(wallet)) if (p.state !== 'done' && ((refreshed && discoveryOK) || ['reconciling','unknown','submitting'].includes(p.state))) check(p.token)
    await sleep(500)
  }
  clearInterval(sampling)
  phase='stopping'
  writeHeartbeat()
  while (busy.size) await sleep(200)
  // PM2 may kill us while an order is in flight; persisted submitting state prevents replay.
  stopHeartbeat()
  log('shutdown',{ inFlight:busy.size })
  process.exit(0)
}
main().catch(error => { log('fatal_configuration_or_storage_error',stopErrorDetails(error)); process.exit(1) })
