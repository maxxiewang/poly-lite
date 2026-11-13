import { claimStopProcess } from '../weather-stop-loss/process-lock'
import { StopEngine } from '../weather-stop-loss/engine'
import { stopStore } from '../weather-stop-loss/store'
import { stopConfig } from '../weather-stop-loss/config'
import { parseBook, weatherYes } from '../weather-stop-loss/logic'
import { fetchCurrentPolymarketPositions } from '../services/polymarket/current-positions-client'
import { auditPolymarketToken, fetchPolymarketTokenBalance, placeWeatherStopSell, reconcilePolymarketOrder } from '../services/polymarket/fak-order-client'
import { manualTradingControlRepository } from '../database/repositories/manual-trading-control-repository'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve,ms))
const log = (event: string, fields: Record<string,unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(),service: 'weather-stop-loss',event,...fields }))
async function json(url: string) {
  const r = await fetch(url,{ cache: 'no-store',signal: AbortSignal.timeout(3000) })
  if (!r.ok) throw new Error(`http_${r.status}`)
  return r.json()
}
async function main() {
  const { wallet,enabled } = stopConfig()
  if (!enabled) { log('disabled'); setInterval(() => log('disabled'),60000); return }
  const store = stopStore()
  claimStopProcess(store.db,wallet)
  let running = true
  process.once('SIGTERM',() => { running = false })
  process.once('SIGINT',() => { running = false })
  // Capture the initial scope once, atomically. Restarting never enrolls new purchases.
  while (running && !store.initialized(wallet)) {
    try {
      const positions = await fetchCurrentPolymarketPositions(wallet,{ rejectTruncated: true })
      const selected = []
      for (const p of positions.filter(weatherYes)) {
        if (manualTradingControlRepository.isAssetManaged(p.asset)) continue
        const markets = await json(`https://gamma-api.polymarket.com/markets?clob_token_ids=${encodeURIComponent(p.asset)}`)
        if (!Array.isArray(markets) || markets.length !== 1) throw new Error('market_identity_missing')
        const m = markets[0]
        const tokens = typeof m.clobTokenIds === 'string' ? JSON.parse(m.clobTokenIds) : m.clobTokenIds
        const outcomes = typeof m.outcomes === 'string' ? JSON.parse(m.outcomes) : m.outcomes
        if (m.conditionId !== p.conditionId || m.slug !== p.slug || !Array.isArray(tokens) || !Array.isArray(outcomes)
          || tokens[outcomes.findIndex((o: string) => o.toLowerCase() === 'yes')] !== p.asset) throw new Error('market_identity_mismatch')
        if (m.closed === true || m.active !== true || m.acceptingOrders !== true) continue
        selected.push({ token: p.asset,conditionId: p.conditionId,title: p.title,size: p.size })
      }
      store.initialize(wallet,selected)
      store.event(wallet,null,'cohort_initialized',{ count: selected.length })
      log('cohort_initialized',{ count: selected.length,threshold: .30,sellFloor: 'market_tick',scope: 'existing_weather_yes_only' })
    } catch (error) { log('initialization_retry',{ reason: safeReason(error) }); await sleep(10000) }
  }
  const engine = new StopEngine(store,{
    book: async token => parseBook(await json(`https://clob.polymarket.com/book?token_id=${encodeURIComponent(token)}`),token),
    balance: async token => {
      const r = await fetchPolymarketTokenBalance(token) as { shares?: number }
      if (typeof r.shares !== 'number') throw new Error('invalid_balance')
      return r.shares
    },
    openOrders: async token => {
      const r = await auditPolymarketToken({ tokenId: token }) as { openOrders?: unknown[] }
      if (!Array.isArray(r.openOrders)) throw new Error('invalid_open_orders')
      return r.openOrders
    },
    sell: (tokenId,shares,minPrice,attempt) => placeWeatherStopSell({ tokenId,shares,minPrice },attempt),
    reconcile: async (tokenId,orderId,requestedShares) => {
      const r = await reconcilePolymarketOrder({ tokenId,orderId,requestedShares,attempts: 1 }) as { terminal?: boolean; filledShares?: number | null; isOpen?: boolean }
      return { terminal: r.terminal === true && r.isOpen === false,filled: typeof r.filledShares === 'number' ? r.filledShares : null }
    },
    blocked: token => manualTradingControlRepository.isAssetManaged(token),
  })
  const busy = new Set<string>(), nextCheck = new Map<string,number>()
  const check = (token: string) => {
    if (!running || busy.size >= 4 || busy.has(token) || Date.now() < (nextCheck.get(token) ?? 0)) return
    busy.add(token)
    void engine.step(wallet,token).catch(error => {
      log('position_check_failed',{ token,reason: safeReason(error) })
      nextCheck.set(token,Date.now()+5000)
    }).finally(() => { busy.delete(token); nextCheck.set(token,Math.max(nextCheck.get(token) ?? 0,Date.now()+(store.get(wallet,token)?.note === 'order_rejected' ? 15000 : 2000))) })
  }
  // WS is a low-latency wake-up hint only. Trading always uses a fresh REST book.
  let socket: WebSocket | undefined, lastMessage = 0, lastConnect = 0, heartbeat = 0
  const tokens = store.positions(wallet).filter(p => p.state !== 'done').map(p => p.token)
  const allowed = new Set(tokens)
  while (running) {
    const now = Date.now()
    if (tokens.length && (!socket || socket.readyState === WebSocket.CLOSED) && now-lastConnect >= 5000) {
      lastConnect = now
      const ws = new WebSocket('wss://ws-subscriptions-clob.polymarket.com/ws/market'); socket = ws; lastMessage = now
      ws.onopen = () => { ws.send(JSON.stringify({ assets_ids: tokens,type: 'market',custom_feature_enabled: true })); log('stream_connected') }
      ws.onmessage = message => {
        lastMessage = Date.now()
        try {
          const payload = JSON.parse(String(message.data))
          for (const m of Array.isArray(payload) ? payload : [payload]) {
            if (allowed.has(m.asset_id)) check(m.asset_id)
            for (const change of m.price_changes ?? []) if (allowed.has(change.asset_id)) check(change.asset_id)
          }
        } catch { /* PONG and malformed frames cannot trigger an order directly. */ }
      }
      ws.onerror = () => { ws.close() }
    }
    if (socket?.readyState === WebSocket.OPEN && now-lastMessage > 25000) { socket.close(); log('stream_stale_rest_fallback') }
    if (socket?.readyState === WebSocket.OPEN && now-heartbeat >= 10000) socket.send('PING')
    for (const p of store.positions(wallet)) if (p.state !== 'done') check(p.token)
    if (now-heartbeat >= 10000) {
      heartbeat = now
      const states = store.positions(wallet).map(p => ({ token:p.token,state:p.state,remaining:p.remaining,note:p.note }))
      store.heartbeat(wallet,{ inFlight:busy.size,streamConnected:socket?.readyState === WebSocket.OPEN })
      log('heartbeat',{ threshold:.30,inFlight:busy.size,states })
    }
    await sleep(500)
  }
  socket?.close()
  // PM2 may kill us while an order is in flight; persisted submitting state prevents replay.
  log('shutdown',{ inFlight:busy.size })
  process.exit(0)
}
function safeReason(error: unknown) {
  const text = error instanceof Error ? error.message : ''
  return /^[a-z_]+(?:_\d+)?$/.test(text) ? text : 'request_failed'
}
main().catch(() => { log('fatal_configuration_or_storage_error'); process.exit(1) })
