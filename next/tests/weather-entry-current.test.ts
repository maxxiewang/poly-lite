import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { currentEntrySignal } from '../weather-entry/current-entry'
import { candidates, isLocalMarketDay } from '../weather-entry/markets'
import { MarketWatch } from '../weather-entry/strategy'
import { OrderJournal } from '../weather-entry/journal'
const at = Date.parse('2026-11-15T05:28:00Z')
const target = candidates(new Date(at)).find(c => c.city.id === 49)!
const market = {...target, accepting:true, preopen:false, buckets:[{token:'1',conditionId:'1',label:'15°C'}]}
const history = (minimum=.65, samples=60) => ({minimum,samples,fetchedAt:at,newestAt:at})
function watch(ask: number, time=at) {
 const w = new MarketWatch(market); w.update(new Map([['1',ask]]),time,false); return w
}
test('all seven cities discover only their own local today, including date differences', () => {
 const cs = candidates(new Date('2026-11-15T01:00:00Z'))
 assert.equal(cs.length,7)
 assert.equal(cs.find(c=>c.city.id===49)?.day,'2026-11-15')
 assert.equal(cs.find(c=>c.city.id===37)?.day,'2026-11-14')
 assert.equal(isLocalMarketDay(market,Date.parse('2026-11-15T16:00:00Z')),false)
})
test('98/99 pause then 95 qualifies without a new crossing, even after restart', () => {
 for(const price of [.98,.99]) assert.equal(currentEntrySignal(watch(price),at,.98,()=>history()),undefined)
 const w=watch(.99); const later=at+7*60_000
 w.update(new Map([['1',.95]]),later,false)
 const calls:number[]=[]
 assert.ok(currentEntrySignal(w,later,.98,(_t,t)=>{calls.push(t);return history()}))
 assert.deepEqual(calls,[later])
 assert.ok(currentEntrySignal(watch(.95,later),later,.98,()=>history()))
})
test('history failure pauses; each later check uses current window, 65 included', () => {
 const w=watch(.95)
 assert.equal(currentEntrySignal(w,at,.98,()=>history(.64)),undefined)
 assert.equal(currentEntrySignal(w,at,.98,()=>history(.70,59)),undefined)
 assert.ok(currentEntrySignal(w,at+1000,.98,()=>history(.65)))
 assert.equal(currentEntrySignal(w,at+2000,.98,()=>history(.64)),undefined)
})
test('current price threshold, closed market, stale quote and next local day block entry', () => {
 assert.equal(currentEntrySignal(watch(.89),at,.98,()=>history()),undefined)
 assert.ok(currentEntrySignal(watch(.90),at,.98,()=>history()))
 assert.equal(currentEntrySignal(watch(.95),at+301000,.98,()=>history()),undefined)
 const w=watch(.95);w.market={...market,accepting:false}
 assert.equal(currentEntrySignal(w,at,.98,()=>history()),undefined)
 const tomorrow=Date.parse('2026-11-15T16:00:00Z')
 assert.equal(currentEntrySignal(watch(.95,tomorrow),tomorrow,.98,()=>history()),undefined)
})
test('no-send reservation can release, unknown/accepted remain blocked and legacy 100 end is removed on restart', () => {
 const db=new Database(':memory:');try {
 let j=new OrderJournal(db)
 j.claim(market.key,'sig','1',5);j.releaseNotSent(market.key);assert.equal(j.hasClaim(market.key),false)
 j.claim(market.key,'sig','1',5);j.update(market.key,'unknown',null,{});j.releaseNotSent(market.key)
 assert.equal(j.hasClaim(market.key),true)
 j.update(market.key,'acknowledged','order',{});j.releaseNotSent(market.key);assert.equal(j.hasClaim(market.key),true)
 j.endDay('other','price_at_100');j=new OrderJournal(db);assert.equal(j.isEnded('other'),false)
 }finally{db.close()}
})

test('startup releases only legacy closed reservations with explicit no-send evidence', () => {
 const db=new Database(':memory:'); try {
 let j=new OrderJournal(db)
 j.claim('old','sig','1',5); j.update('old','closed',null,{})
 j.recordEvent(new Date().toISOString(),'old','order_not_sent',{cityDay:'old',token:'1'})
 j.claim('unknown','sig','1',5);j.update('unknown','unknown',null,{})
 j.claim('closed_without_evidence','sig','1',5);j.update('closed_without_evidence','closed',null,{})
 j=new OrderJournal(db)
 assert.equal(j.hasClaim('old'),false)
 assert.equal(j.hasClaim('unknown'),true)
 assert.equal(j.hasClaim('closed_without_evidence'),true)
 }finally{db.close()}
})

test('100 pauses entry and a later 95 resumes without another crossing',()=>{
 const w=watch(1)
 assert.equal(currentEntrySignal(w,at,.98,()=>history()),undefined)
 assert.equal(w.consumed,false)
 w.update(new Map([['1',.95]]),at+1000,false)
 assert.ok(currentEntrySignal(w,at+1000,.98,()=>history()))
})
