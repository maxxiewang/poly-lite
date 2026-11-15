import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import {terminalLeader,TerminalConfirmation,readTerminalBook,readTerminalPanel} from '../weather-entry/terminal-market'
import {OrderJournal} from '../weather-entry/journal'
const tokens=['a','b','c']
const qingdao=[{token:'a',ask:null,bid:.999},{token:'b',ask:.001,bid:null},{token:'c',ask:.001,bid:null}]
const chongqing=[{token:'a',ask:.999,bid:.996},...qingdao.slice(1)]
test('Qingdao empty ask and Chongqing 99.9 ask both qualify; regular high prices do not',()=>{
 assert.equal(terminalLeader(tokens,qingdao)?.token,'a')
 assert.equal(terminalLeader(tokens,chongqing)?.token,'a')
 for(const ask of [.98,.99,.998])assert.equal(terminalLeader(tokens,[{token:'a',ask,bid:.97},...qingdao.slice(1)]),undefined)
 assert.equal(terminalLeader(tokens,[{token:'a',ask:null,bid:.998},...qingdao.slice(1)]),undefined)
})
test('incomplete panels, missing low asks, multiple leaders and invalid prices never finish a day',()=>{
 for(const panel of [qingdao.slice(0,2),[qingdao[0],qingdao[1],qingdao[1]],
 [qingdao[0],{token:'b',ask:null,bid:null},qingdao[2]],
 [qingdao[0],{token:'b',ask:.002,bid:null},qingdao[2]],
 [qingdao[0],{token:'b',ask:.999,bid:.99},qingdao[2]],
 [qingdao[0],{token:'b',ask:NaN,bid:null},qingdao[2]]])assert.equal(terminalLeader(tokens,panel),undefined)
})
test('two consecutive separate rounds of same leader required; interruption, bounce and long gap reset',()=>{
 const c=new TerminalConfirmation()
 assert.equal(c.observe('day',tokens,qingdao,0),undefined)
 assert.ok(c.observe('day',tokens,qingdao,30000))
 c.reset();c.observe('day',tokens,qingdao,0);c.observe('day',tokens,[],30000)
 assert.equal(c.observe('day',tokens,qingdao,60000),undefined)
 c.reset();c.observe('day',tokens,qingdao,0)
 assert.equal(c.observe('day',tokens,qingdao,200000),undefined)
 c.reset();c.observe('day',tokens,qingdao,0)
 const other=[{token:'a',ask:.001,bid:null},{token:'b',ask:.999,bid:.99},qingdao[2]]
 assert.equal(c.observe('day',tokens,other,30000),undefined)
 assert.ok(c.observe('day',tokens,other,60000))
 assert.equal(new TerminalConfirmation().observe('day',tokens,qingdao,90000),undefined)
})
test('full-panel fetch failure rejects entire round; empty arrays are distinct from absent data',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({asset_id:'a',timestamp:String(Date.now()),bids:[{price:'.999',size:'10'}],asks:[]}))
 assert.deepEqual(await readTerminalBook('a'),qingdao[0])
 await assert.rejects(()=>readTerminalBook('wrong'),/invalid_terminal_book/)
 await assert.rejects(()=>readTerminalPanel(tokens,async token=>{if(token==='b')throw new Error('timeout');return {...qingdao[0],token}}),/timeout/)
 t.mock.method(globalThis,'fetch',async()=>Response.json({asset_id:'a',timestamp:String(Date.now()),bids:[]}))
 await assert.rejects(()=>readTerminalBook('a'),/invalid_terminal_book/)
})
test('terminal result and evidence survive restart and event pruning without claiming an order',()=>{
 const db=new Database(':memory:');try{
 let j=new OrderJournal(db)
 const e={reason:'near_terminal' as const,token:'a',label:'15°C',bid:.999,ask:null,confirmedAt:30000,otherBuckets:2}
 j.endDay('49:2026-11-15','near_terminal',e);db.prepare('DELETE FROM weather_entry_events').run()
 j=new OrderJournal(db);assert.equal(j.isEnded('49:2026-11-15'),true);assert.deepEqual(j.endEvidence('49:2026-11-15'),e)
 assert.equal(j.hasClaim('49:2026-11-15'),false);assert.equal(j.isEnded('49:2026-11-16'),false)
 }finally{db.close()}
})
