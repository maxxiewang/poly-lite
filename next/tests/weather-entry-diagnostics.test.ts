import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import {DiagnosticLog, DiagnosticChanges} from '../weather-entry/diagnostic-log'
import {OrderJournal} from '../weather-entry/journal'
import {setTimeout as delay} from 'node:timers/promises'
async function drain(log: DiagnosticLog) {
 for(let i=0;i<300 && log.stats().pending;i++)await delay(10)
 assert.equal(log.stats().pending,0)
}
test('archive survives locked database and reservations are independent',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entry-diagnostics-'))
 const db=new Database(path.join(dir,'db.sqlite'));const journal=new OrderJournal(db)
 const log=new DiagnosticLog(path.join(dir,'db.sqlite'),path.join(dir,'logs'))
 try {
  log.write('run','entry_waiting',{cityId:26,day:'2026-11-15',reason:'history_incomplete'})
  await drain(log)
  assert.equal((db.prepare('SELECT count(*) AS n FROM weather_entry_events').get() as {n:number}).n,1)
  db.exec('BEGIN EXCLUSIVE')
  log.write('run','entry_waiting',{cityId:26,day:'2026-11-15'})
  await drain(log);assert.equal(log.failed,1);db.exec('ROLLBACK')
  assert.equal(journal.claim('26:2026-11-15','s','t',5),'claimed')
  const file=path.join(dir,'logs',new Date().toISOString().slice(0,10)+'.jsonl')
  assert.equal(fs.readFileSync(file,'utf8').trim().split('\n').length,2)
 }finally{await log.close();db.close();fs.rmSync(dir,{recursive:true,force:true})}
})
test('failed storage, uncloneable data and queue overflow never throw',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entry-log-fail-'));fs.writeFileSync(path.join(dir,'file'),'x')
 const log=new DiagnosticLog(path.join(dir,'missing.sqlite'),path.join(dir,'file'))
 try {
  assert.doesNotThrow(()=>log.write('r','bad',{callback:()=>{}}))
  for(let i=0;i<1005;i++)log.write('r','test')
  assert.equal(log.stats().pending,1000);assert.equal(log.dropped,6)
  await drain(log);assert.equal(log.failed,1000)
 }finally{await log.close();fs.rmSync(dir,{recursive:true,force:true})}
})
test('waiting events record transitions and minute summaries',()=>{
 const changes=new DiagnosticChanges()
 assert.ok(changes.observe('city','history_below_floor',0))
 assert.equal(changes.observe('city','history_below_floor',1),undefined)
 assert.equal(changes.observe('city','history_below_floor',60000)?.suppressedRepeats,1)
 assert.equal(changes.observe('city','qualified',60001)?.previousReason,'history_below_floor')
})

test('read-only diagnostics expose coverage, related service events and paginated city records',async()=>{
 const {readDashboard}=await import('../weather-entry/status-reader')
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entry-monitor-'));const filename=path.join(dir,'db.sqlite')
 const db=new Database(filename);const journal=new OrderJournal(db)
 try {
  journal.recordEvent('2026-11-15T00:00:00Z','run','worker_started',{codeVersion:'abc'})
  journal.recordEvent('2026-11-15T00:00:00Z','unrelated','worker_started',{})
  for(let i=0;i<105;i++)journal.recordEvent('2026-11-15T12:00:00Z','run','entry_waiting',{cityId:49,day:'2026-11-15'})
  const first=readDashboard(filename,{city:49,day:'2026-11-15',detail:true})
  assert.equal(first.coverage?.count,105);assert.equal(first.events.length,100);assert.equal(first.hasMoreEvents,true)
  assert.equal(first.serviceEvents?.length,1);assert.equal(first.serviceEvents?.[0].fields.codeVersion,'abc')
  const second=readDashboard(filename,{city:49,day:'2026-11-15',detail:true,before:first.events.at(-1)!.id})
  assert.equal(second.events.length,5);assert.equal(second.hasMoreEvents,false)
  const downloaded=readDashboard(filename,{city:49,day:'2026-11-15',detail:true,download:true})
  assert.equal(downloaded.events.length,105)
  assert.equal((db.prepare('SELECT count(*) AS n FROM weather_entry_events').get() as {n:number}).n,107)
 }finally{db.close();fs.rmSync(dir,{recursive:true,force:true})}
})

test('timeline correlates guard reason with attempt and groups repeat failures without mixing runs',async()=>{
 const {diagnosticTimeline}=await import('../weather-entry/diagnostic-timeline')
 const base={at:'2026-11-15T12:00:00Z',runId:'r',cityKey:'49:2026-11-15'}
 const rows=[
  {...base,id:4,event:'order_not_sent',fields:{attemptId:'b',errorCategory:'market_stream_changed'}},
  {...base,id:3,event:'submission_guard_rejected',fields:{attemptId:'b',reason:'socket_disconnected'}},
  {...base,id:2,event:'order_not_sent',fields:{attemptId:'a',errorCategory:'market_stream_changed'}},
  {...base,id:1,event:'submission_guard_rejected',fields:{attemptId:'a',reason:'socket_disconnected'}}]
 const timeline=diagnosticTimeline(rows)
 assert.equal(timeline.length,1);assert.equal(timeline[0].count,2);assert.equal(timeline[0].row.fields.reason,'socket_disconnected')
})

test('mechanical trigger evidence survives closed orders, expired snapshots and event filtering', async () => {
 const {readDashboard}=await import('../weather-entry/status-reader')
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entry-signals-'))
 const filename=path.join(dir,'db.sqlite'),db=new Database(filename),journal=new OrderJournal(db)
 const day='2026-11-15',key=`49:${day}`,at='2026-11-15T08:20:00Z'
 try {
  const evidence={at,bucket:'18°C',bestAsk:.93,bestBid:.91,spreadCents:2,historyMinimum:.66}
  assert.equal(journal.recordSignal(key,evidence),true)
  assert.equal(journal.recordSignal(key,{...evidence,at:'2026-11-15T08:21:00Z'}),false)
  journal.claim(key,`weather-floor65:${key}`,'1',5)
  journal.update(key,'closed','order',{})
  journal.recordEvent(at,'older','pre_submit',{cityDay:key,signalId:`weather-floor65:${key}`,token:'1',reason:'ready',bucket:'18°C',bestAsk:.92})
  const dshKey=`6:${day}`,dshId=`weather-dsh:${dshKey}:run`
  journal.claim(dshKey,dshId,'2',5)
  journal.recordEvent(at,'dsh','pre_submit',{cityDay:dshKey,signalId:dshId,token:'2',reason:'ready',bucket:'20°C'})

  const history=readDashboard(filename,{day,event:'order_reconciled',before:1})
  assert.equal(history.status,null)
  assert.equal(history.events.length,0)
  assert.equal(history.orders.find(order=>order.key===key)?.status,'closed')
  assert.deepEqual(history.mechanicalSignals,{[key]:{...evidence,source:'signal'}})
  assert.deepEqual(readDashboard(filename,{summary:true,day}).mechanicalSignals,history.mechanicalSignals)
  assert.equal(readDashboard(filename,{city:6,day,detail:true}).mechanicalSignals?.[key],undefined)
  assert.deepEqual(readDashboard(filename,{city:49,day:'2026-11-16'}).mechanicalSignals,{})

  db.exec('DROP TABLE weather_entry_signals')
  const legacy=readDashboard(filename,{day}).mechanicalSignals
  assert.equal(legacy?.[key]?.source,'legacy_book_check')
  assert.equal(legacy?.[key]?.at,at)
  assert.equal(legacy?.[key]?.bestAsk,.92)
  assert.equal(legacy?.[dshKey],undefined)
 } finally {db.close();fs.rmSync(dir,{recursive:true,force:true})}
})
