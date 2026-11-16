import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import {entryContinuityChanged} from '../weather-entry/execution-continuity'
import {MarketWatch} from '../weather-entry/strategy'
import {candidates} from '../weather-entry/markets'
import {OrderJournal} from '../weather-entry/journal'
const now=Date.parse('2026-11-16T05:00:00Z')
const market={...candidates(new Date(now))[0],accepting:true,preopen:false,buckets:[{token:'1',conditionId:'1',label:'15°C'}]}
const state={stopping:false,ended:false,current:true,connected:true,now}
test('own successful reservation does not block either pre-dispatch guard; a second order remains blocked',()=>{
 const db=new Database(':memory:');try{
 const j=new OrderJournal(db),w=new MarketWatch(market)
 const check=()=>entryContinuityChanged(w,market,'1',0,0,state)
 assert.equal(check(),false)
 assert.equal(j.claim(market.key,'signal','1',5),'claimed')
 w.consumed=true // same state transition as worker logDecision(order_claim)
 assert.equal(check(),false)
 assert.equal(check(),false)
 assert.equal(j.claim(market.key,'other','1',5),'duplicate_city_day')
 }finally{db.close()}
})
test('actual closure, disconnection, gaps, market replacement and midnight still stop dispatch',()=>{
 for(const patch of [{stopping:true},{ended:true},{current:false},{connected:false},{now:now+86400000}]){
 assert.equal(entryContinuityChanged(new MarketWatch(market),market,'1',0,0,{...state,...patch}),true)
 }
 const w=new MarketWatch(market);w.gap();assert.equal(entryContinuityChanged(w,market,'1',0,0,state),true)
 const tokenGap=new MarketWatch(market);tokenGap.invalidateToken('1','stale');assert.equal(entryContinuityChanged(tokenGap,market,'1',0,0,state),true)
 const closed=new MarketWatch({...market,accepting:false});assert.equal(entryContinuityChanged(closed,market,'1',0,0,state),true)
})

test('diagnostic reasons distinguish disconnection, market gap and token gap', async()=>{
 const {entryContinuityReason}=await import('../weather-entry/execution-continuity')
 assert.equal(entryContinuityReason(new MarketWatch(market),market,'1',0,0,{...state,connected:false}),'socket_disconnected')
 const w=new MarketWatch(market);w.gap()
 assert.equal(entryContinuityReason(w,market,'1',0,0,state),'market_revision_changed')
 const token=new MarketWatch(market);token.invalidateToken('1','stale')
 assert.equal(entryContinuityReason(token,market,'1',0,0,state),'token_revision_changed')
})
