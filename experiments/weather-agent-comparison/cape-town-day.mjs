// Virtual-time experiment on a frozen, settled event. All times internally UTC ms.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mock } from 'node:test'
import { Mastra } from '@mastra/core/mastra'
import { createStep, createWorkflow, Scheduler } from '@mastra/core/workflows'
import { InMemoryDB, InMemorySchedulesStorage } from '@mastra/core/storage'
import { createAfterScheduleRecord, ScheduleId } from '@deepseek-ai/dsh-schedule'
import { Session } from '@deepseek-ai/dsh-session'
import { z } from 'zod'

const dir = new URL('../../output/weather/cape_town_lifecycle_20261130/', import.meta.url)
const data = JSON.parse(fs.readFileSync(new URL('sources.json', dir)))
const start = Date.parse('2026-11-30T00:00:00+02:00')
const dayEnd = start + 86400000
const close = data.cutoff * 1000
const local = t => new Intl.DateTimeFormat('en-GB', {
  timeZone:'Africa/Johannesburg', day:'2-digit', hour:'2-digit',minute:'2-digit', second:'2-digit',
}).format(t)
assert.equal(data.closed,true)
assert.equal(data.winner.length,1)
assert.equal(data.markets.length,11)
const reports = data.metar.filter(r => r.obsTime*1000 >= start && r.obsTime*1000 < dayEnd)
const external = [
  {t:start,kind:'open day'}, {t:dayEnd,kind:'end observation day'}, {t:close,kind:'closed'},
  ...reports.map(r => ({t:Date.parse(r.receiptTime),kind:r.metarType})),
  ...data.taf.map(r => ({t:Date.parse(r.dbPopTime),kind:'TAF'})),
].filter(e => e.t >= start && e.t <= close).sort((a,b) => a.t-b.t)
const histories = data.markets.map(m => m.history.toSorted((a,b) => a.t-b.t))
function facts(t) {
  const visible = reports.filter(r => Date.parse(r.receiptTime)<=t && r.metarType!=='SPECI')
    .sort((a,b) => a.obsTime-b.obsTime)
  const prices = histories.flatMap((history,i) => {
    const row = history.findLast(r => r.t*1000<=t)
    return row && t-row.t*1000<=300000 ? [{label:data.markets[i].label,p:row.p}] : []
  }).sort((a,b) => b.p-a.p)
  const taf = data.taf.findLast(r => Date.parse(r.dbPopTime)<=t)
  // These archived FACT routine reports carry whole-degree body temperatures.
  assert(visible.every(r => Number.isInteger(r.temp) && !/\bT\d{8}\b/.test(r.rawOb)))
  return { fresh:prices.length, top:prices.length===11 ? prices.slice(0,2) : [],
    temperature:visible.at(-1)?.temp ?? null, high:visible.length ? Math.max(...visible.map(r=>r.temp)) : null,
    forecast:taf?.rawTAF ?? null }
}
function plan({t, snapshot}) {
  if(t>=dayEnd) return {minutes:null,why:'await closure'}
  if(snapshot.fresh<11) return {minutes:5,why:'incomplete panel'}
  const [first,second]=snapshot.top
  if(first.p-second.p<0.15) return {minutes:5,why:'contested'}
  if(first.p>=0.90) return {minutes:30,why:'concentrated'}
  return {minutes:15,why:'observe leader'}
}
const io=z.custom()
const workflow=createWorkflow({id:'review',inputSchema:io,outputSchema:io}).then(createStep({
  id:'plan',inputSchema:io,outputSchema:io,execute:async({inputData})=>plan(inputData),
})).commit()
const mastra=new Mastra({workflows:{review:workflow},logger:false})
const store=new InMemorySchedulesStorage({db:new InMemoryDB()})
let fires=0
const scheduler=new Scheduler({schedulesStore:store,pubsub:{publish:async(_,msg)=>{
  assert.equal(msg.type,'workflow.start')
  fires++
}}})
const session=Session.create(data.slug)
// Pinned DSH distribution: exercise its actual host timer with an isolated
// session, in-memory task repository and acknowledged test inbox.
const { ScheduleRuntime } = await import(new URL('./types/runtime.js',
  import.meta.resolve('@deepseek-ai/dsh-schedule')))
const tasks = new Map()
let deliveries = 0
const agent = {session, whenIdle: async () => {}, followup(message) {
  session.append('user/message',message,{surfaceOp:'append'})
  deliveries++
}}
const host = { agents:{withoutInitiator:work=>work()}, get:()=>undefined,
  waterfall:(_event,_id,resolve)=>resolve(), sessions:{flush:async()=>true}, logger:console }
const runtime = new ScheduleRuntime(host,()=>[...tasks.values()],work=>work(),
  async task=>tasks.set(task.record.id,task),()=>{},
  {retention:{days:30,records:100},newSessionIntervalMs:60000},async()=>agent)
async function drive() {
  runtime.requestDrive()
  await new Promise(resolve=>setImmediate(resolve))
}
async function replay(framework) {
  let index=0, pending=null, replacements=0
  const rows=[]
  const superseded=[]
  while(index<external.length) {
    const next=external[index]
    const fromTimer=pending && pending.t<next.t
    const t=fromTimer ? pending.t : next.t
    mock.timers.setTime(t)
    const reasons=[]
    if(!fromTimer) {
      while(external[index]?.t===t) reasons.push(external[index++].kind)
    } else reasons.push('timer')
    if(pending) {
      if(fromTimer && framework==='Mastra') {
        const before=fires
        await scheduler.tick()
        await scheduler.tick()
        assert.equal(fires-before,1)
      } else if(fromTimer) {
        const before=deliveries
        await drive()
        await drive()
        assert.equal(deliveries-before,1)
        assert.equal(tasks.get(pending.id).status,'ended')
      } else if(!fromTimer) {
        if(framework==='Mastra') await store.deleteSchedule(pending.id)
        else tasks.delete(pending.id)
        superseded.push(pending.id)
        replacements++
      }
      pending=null
    }
    const snapshot=facts(t)
    const frame={t,snapshot,reasons}
    let decision
    if(framework==='Mastra') {
      const run=await mastra.getWorkflow('review').createRun()
      const result=await run.start({inputData:frame})
      assert.equal(result.status,'success')
      decision=result.result
    } else {
      session.append('user/message',{role:'user',source:{kind:'user'},content:[{type:'text',text:JSON.stringify(frame)}]},{surfaceOp:'append'})
      decision=plan(JSON.parse(session.deriveMessages().at(-1).content[0].text))
    }
    if(decision.minutes!==null) {
      const id='review-'+rows.length
      let due=t+decision.minutes*60000
      if(framework==='Mastra') {
        await store.createSchedule({id,cron:'',target:{type:'workflow',workflowId:'review'},
          status:'active',nextFireAt:due,runAt:due,createdAt:t,updatedAt:t})
      } else {
        const record=createAfterScheduleRecord(ScheduleId(id),'Review FACT',decision.minutes*60,t,'Cape Town')
        due=Date.parse(record.scheduledAt)
        tasks.set(id,{record,status:'active',target:{kind:'session',sessionId:data.slug},
          involvedSessionIds:[data.slug],deliveryHistory:{records:[]}})
      }
      pending={id,t:due}
    }
    rows.push({time:local(t),...frame,...decision,next:pending ? local(pending.t) : null})
  }
  assert.equal(pending,null)
  if(framework==='Mastra') {
    const before=fires
    await scheduler.tick()
    assert.equal(fires,before)
    for(const id of superseded) assert.equal(await store.getSchedule(id),null)
  }
  if(framework==='DSH') {
    await drive()
    assert.equal(deliveries,fires)
    for(const id of superseded) assert.equal(tasks.has(id),false)
  }
  return {rows,replacements}
}
mock.timers.enable({apis:['Date'],now:start})
try {
  const a=await replay('Mastra')
  mock.timers.setTime(start)
  const b=await replay('DSH')
  assert.deepEqual(a,b)
  assert.equal(a.rows.at(-1).snapshot.high+'°C',data.winner[0])
  const summary={observations:a.rows.length,replacements:a.replacements,timerFires:fires,dshDeliveries:deliveries,
    routine:reports.filter(r=>r.metarType!=='SPECI').length,special:reports.filter(r=>r.metarType==='SPECI').length,
    missingPanels:a.rows.filter(r=>r.snapshot.fresh<11).length,winner:data.winner[0],closed:local(close)}
  fs.writeFileSync(new URL('replay.json',dir),JSON.stringify({summary,...a},null,2)+'\n')
  console.log(summary)
} finally { await runtime.dispose(); mock.timers.reset() }
