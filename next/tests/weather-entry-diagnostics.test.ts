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
