import assert from 'node:assert/strict'
import test from 'node:test'
import Database from 'better-sqlite3'
import { candidates } from '../weather-entry/markets'
import { readWeatherEntryConfig } from '../weather-entry/config'
import { currentEntrySignal } from '../weather-entry/current-entry'
import { historicalWindow } from '../weather-entry/price-history'
import { MarketWatch } from '../weather-entry/strategy'
import { orderSize, submitMechanicalOrder } from '../weather-entry/mechanical-orders'
import { handleSignal } from '../weather-entry/execution'
import { OrderJournal } from '../weather-entry/journal'

const config = readWeatherEntryConfig({ NODE_ENV: 'test' })
const bucket = { token: '123', label: 'A', conditionId: '0x' + '1'.repeat(64), signingVersion: 2 as const }
test('local 08:00 changes both legs for A and only FAK for B', () => {
  assert.equal(config.ordersEnabled, false)
  for (const [id, time, paired] of [[49,'2026-07-01T00:00Z',true],[36,'2026-07-01T15:00Z',true],
      [33,'2026-07-01T13:00Z',false],[32,'2026-01-01T14:00Z',false]] as const) {
    const city = candidates().find(c => c.city.id === id)!.city
    const at = Date.parse(time)
    assert.deepEqual(orderSize(city, config.sizing, at-1), {amount:5, shares:paired?5:0, early:true})
    assert.deepEqual(orderSize(city, config.sizing, at), {amount:7, shares:paired?7:0, early:false})
  }
})

test('all eight rules use exact local window, inclusive threshold and exclusive 95', () => {
  const at = Date.parse('2026-12-31T09:00Z')
  for (const target of candidates(new Date(at))) {
    const {minutes,threshold} = target.city
    const watch = new MarketWatch({...target,preopen:false,accepting:true,buckets:[bucket]})
    const pts = Array.from({length:61},(_,i)=>({t:at/1000-60*(61-i),p:i < 61 - minutes ? .64 : .65}))
    const history = () => historicalWindow(pts,at,at,.65,minutes*60_000)
    const check = (p:number) => {
      watch.update(new Map([[bucket.token,p]]), at, false)
      return currentEntrySignal(watch,at,.95,history)
    }
    assert.equal(check(threshold-.001),undefined)
    assert.equal(check(.95),undefined)
    assert.equal(check(threshold)?.samples,minutes)
    pts.at(-1)!.p=.649
    assert.equal(check(.949),undefined)
  }
})

test('mocked book through durable reservation, A pair, B FAK, no restart duplicates', async t => {
  const buckets = [bucket, {...bucket, token:'789', conditionId:'0x'+'2'.repeat(64)}]
  let minSize = '5'
  let ask = '.95'
  t.mock.method(globalThis,'fetch', async (url:string) => {
    if (url.startsWith('https://gamma-api.')) {
      const slug = new URL(url).searchParams.get('slug')
      return Response.json([{slug,active:true,markets:buckets.map(b=>({version:'v1',conditionId:b.conditionId,
        outcomes:['Yes','No'],clobTokenIds:[b.token,b.token+'0'],active:true,acceptingOrders:true}))}])
    }
    assert.match(url,/\/book\?/)
    return Response.json({asset_id:bucket.token,timestamp:String(Date.now()),asks:[{price:ask,size:'20'}],
      bids:[{price:'.85',size:'20'}],min_order_size:minSize,tick_size:'.01'})
  })
  const db = new Database(':memory:')
  t.after(()=>db.close())
  const journal = new OrderJournal(db)
  const calls:string[] = []
  for(const target of candidates()) {
    const market = {...target,preopen:false,accepting:true,buckets}
    const signal = {market,bucket,ask:.9,at:Date.now(),samples:target.city.minutes,minimum:.65,openingVerified:false,reason:'qualified'}
    const attempt = () => handleSignal(signal,{...config,journal,liveSizing:target.city.id===6 ? {...config.sizing,regularShares:5} : config.sizing},()=>undefined,()=>{},{
      warm:async()=>undefined,
      submit:plan=>submitMechanicalOrder(plan,{
        pair:async(input,guard,record)=>{
          guard.beforeSubmit()
          calls.push('pair')
          const result = {fak:{orderId:'f'},gtd:{orderId:'g'}}
          record(result)
          return result
        },
        fak:async(input,guard)=>{guard!.beforeSubmit();calls.push('fak');return {orderId:'f'}},
      }),
    })
    minSize = target.city.id === 6 ? '5.1' : '5'
    ask='.95'
    await attempt()
    assert.equal(journal.hasClaim(target.key),false)
    ask='.94'
    await attempt()
    await attempt()
    assert.equal(new OrderJournal(db).hasClaim(target.key),true)
  }
  assert.deepEqual(calls,['pair','fak','pair','pair','fak','fak','fak','fak'])
  assert.equal(journal.pendingGtd().length,3)
  assert.equal(journal.pending().length,8)
})

test('ambiguous FAK remains locked across restart and does not dispatch twice', async t => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  const journal = new OrderJournal(db)
  let sends = 0
  const api = {
    pair: async () => { throw new Error('unexpected pair') },
    fak: async () => { sends++; throw new Error('timeout') },
  }
  const plan = { journal, key:'33:2026-12-31', signalId:'test', tokenId:'123', signingVersion:2 as const,
    amount:7, maxPrice:.94, guard:{conditionId:bucket.conditionId, deadlineMs:Date.now()+5000, beforeSubmit:()=>{}} }
  await assert.rejects(submitMechanicalOrder(plan,api), /timeout/)
  assert.equal(journal.pending()[0].status,'unknown')
  assert.equal(await submitMechanicalOrder({...plan,journal:new OrderJournal(db)},api),'duplicate')
  assert.equal(sends,1)
})
