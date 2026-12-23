import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { StopChannel } from '../weather-stop-loss/channel'
import { StopTape } from '../weather-stop-loss/history'
import { marketPair, type Frame } from '../weather-stop-loss/market'
import { decision, marketWake, reviewInput, type Appointment } from '../weather-stop-loss/review'
import { StopStore } from '../weather-stop-loss/store'
import { leadContext, leadTrend, sustainedLead } from '../weather-stop-loss/trend'
import { describeEvent } from '../app/weather-stop-loss/stop-view'

const start = Date.parse('2026-12-22T23:00Z')
const pair = marketPair('1',[{city:{id:37},date:'2026-12-22',metarRows:[],allMarkets:[
  {label:'54°F to 55°F',yesTokenId:'1',yesPrice:.3},
  {label:'56°F to 57°F',yesTokenId:'2',yesPrice:.7},
]}],start)
function frame(at:number, lead:number, ask=30):Frame {
  return {at,holder:{at,ask,bid:ask-2,spread:2},higher:{at,ask:ask+lead,bid:ask+lead-1,spread:1},askGap:-lead}
}
function series(leads:number[]) {
  const rows = [frame(start,leads[0])]
  for (const lead of leads) {
    for (let n=0;n<12;n++) rows.push(frame(rows.at(-1)!.at+5000,lead))
  }
  return rows
}

test('40 cents is inclusive, 30 minutes is strict, and continuity requires both book clocks',()=>{
  const rows=series(Array(30).fill(40))
  assert.deepEqual(sustainedLead(rows),{since:start,seconds:1800,qualified:false})
  const last=frame(start+1802500,40)
  assert.equal(sustainedLead([...rows,last])?.qualified,true)
  assert.equal(sustainedLead([...rows,{...last,higher:rows.at(-1)!.higher}])?.qualified,false)
  for(const interruption of [frame(rows[1].at,39.99),{...rows[1],higher:null,askGap:null}]) {
    assert.equal(sustainedLead([rows[0],interruption,...rows.slice(2),last])?.qualified,false)
  }
  assert.equal(sustainedLead([rows[0],...rows.slice(2),last])?.qualified,false)
})

test('growth and acceleration must both be positive over four complete minutes of actual leadership',()=>{
  const rows=series([10,12,16,22])
  const trend=leadTrend(rows)
  assert.deepEqual(trend.minuteMedians,[10,12,16,22])
  assert.deepEqual(trend.speeds,[2,4,6])
  assert.deepEqual(trend.accelerations,[2,2])
  assert.equal(trend.exitEligible,true)
  assert.equal(trend.bidLeadCents,23)
  assert.equal(trend.leadChange30s,0)
  assert.equal(trend.leadChange60s,6)
  assert.equal(trend.leadChange120s,10)
  assert.deepEqual(leadContext(rows),{maxLead5m:22,leadRecovery:0,leadRatio60s:1})
  const recovery=series([30,20])
  recovery[recovery.length-1]=frame(recovery.at(-1)!.at,-2)
  assert.equal(leadContext(recovery).leadRecovery,30)
  assert.equal(leadContext(recovery.slice(-5)).leadRatio60s,null)
  assert.equal(leadTrend(rows.slice(1)).exitEligible,false)
  for(const leads of [[10,12,14,16],[10,18,24,26],[10,10,10,10],[20,14,10,8],[-20,-18,-14,5],[0,2,6,12]]) {
    assert.equal(leadTrend(series(leads)).exitEligible,false)
  }
  assert.equal(leadTrend(series([20,14,10,8])).accelerating,true) // shrinking at a slower rate
  assert.equal(leadTrend(series([10,12,14,16])).expanding,true)
  assert.equal(leadTrend([...rows.slice(0,-1),frame(rows.at(-1)!.at,12)]).exitEligible,false)
  assert.equal(leadTrend([...rows.slice(0,10),...rows.slice(11)]).exitEligible,false)
  const prior={reason:null,appointment:null}
  assert.equal(reviewInput(pair,rows.at(-1)!,rows,'timer',prior).exitAllowed,false)
  assert.equal(reviewInput(pair,rows.at(-1)!,rows,'timer',{...prior,alert:'RAPID_DROP'}).exitAllowed,true)
})

test('DSH trend watches validate, retain identity, show in events and catch transient thresholds',()=>{
  const rows=series([10,12,16,25])
  const watch=(rule:Appointment['marketWatches'][number],samples=rows,token='2')=>{
    const hold={action:'HOLD',reason:'wait',nextCheck:'trend',reviewAfterSeconds:300,wakeOnMetar:true,marketWatches:[rule]}
    assert.equal(decision.safeParse(hold).success,true)
    const event=describeEvent({id:1,at:start,event:'dsh_hold',token:'1',details:JSON.stringify(hold)})
    assert.ok(event.rows.find(([label])=>label==='提前复核')?.[1].includes(' 或 收到新机场报文'))
    return marketWake({at:start,nextCheck:'trend',higherToken:'2',baseline:rows[0],marketWatches:[rule]},samples,token)
  }
  assert.equal(watch({type:'LEAD_AT_LEAST',cents:26}),null)
  assert.equal(watch({type:'LEAD_AT_LEAST',cents:25}),'LEAD_AT_LEAST')
  assert.equal(watch({type:'LEAD_GAIN',cents:15}),'LEAD_GAIN')
  assert.equal(watch({type:'LEAD_GAIN_60S',cents:9}),'LEAD_GAIN_60S')
  assert.equal(watch({type:'LEAD_ACCELERATING'}),'LEAD_ACCELERATING')
  assert.equal(watch({type:'LEAD_ACCELERATING'},rows.slice(0,-1)),null)
  assert.equal(watch({type:'HOLDER_LEADS'},[frame(start+5000,0)]),null)
  assert.equal(watch({type:'HOLDER_LEADS'},[frame(start+5000,-1),frame(start+10000,5)]),'HOLDER_LEADS')
  assert.equal(watch({type:'HOLDER_LEADS'},rows,'3'),'CHALLENGER_CHANGED')
  assert.equal(watch({type:'LEAD_GAIN_60S',cents:9},[rows[0],rows.at(-1)!]),null)
})

test('sustained lead starts review only once and an in-flight reversal vetoes an eligible EXIT',async t=>{
  const db=new Database(':memory:')
  t.after(()=>db.close())
  const store=new StopStore(db)
  store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
  const position=()=>store.get('w','1')!
  let now=start+1800000, lead=40
  t.mock.method(Date,'now',()=>now)
  const tape=new StopTape('1',async()=>pair,async()=>frame(now,lead))
  await tape.sample()
  tape.frames=series(Array(30).fill(40))
  const calls:string[]=[]
  const channel=new StopChannel(store,50,{
    tape:()=>tape,blocked:()=>false,balance:async()=>assert.fail(),book:async()=>assert.fail(),
    decide:async(_,input)=>{
      calls.push(input.wake)
      if(calls.length===1) {
        assert.equal(input.exitAllowed,false)
        return {action:'HOLD',reason:'wait',nextCheck:'trend',reviewAfterSeconds:600,wakeOnMetar:false,
          marketWatches:[{type:'LEAD_ACCELERATING'}]}
      }
      assert.equal(input.exitAllowed,true)
      now+=5000;lead=-2;await tape.sample()
      return {action:'EXIT',reason:'lead accelerated'}
    },
  })
  await channel.step(position())
  assert.equal(position().state,'watching')
  now+=5000;await channel.step(position())
  assert.equal(store.review('w','1')?.alert,'SUSTAINED_LEAD')
  now+=5000;await channel.step(position())
  assert.deepEqual(calls,['SUSTAINED_LEAD'])
  for (const next of [40,42,46,52]) {
    lead=next
    for (let n=0;n<12;n++) {now+=5000;await tape.sample()}
  }
  await channel.step(position())
  assert.deepEqual(calls,['SUSTAINED_LEAD','LEAD_ACCELERATING'])
  assert.equal(position().state,'reviewing')
  assert.equal(store.review('w','1')?.target,null)
  const details=db.prepare("SELECT details FROM weather_stop_events WHERE event='dsh_exit_invalidated'").pluck().get()
  assert.equal(JSON.parse(String(details)).invalid,'lead_recovered')
})

test('a five-minute high expires strictly after 300 seconds and a leading holder cannot exit on a drop',async t=>{
  let now=start
  t.mock.method(Date,'now',()=>now)
  for (const age of [300001,300000]) {
    now=start
    const db=new Database(':memory:')
    t.after(()=>db.close())
    const store=new StopStore(db)
    store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
    const position=()=>store.get('w','1')!
    let calls=0
    const tape=new StopTape('1',async()=>pair,async()=>{
      const ask=now===start ? 95 : 75
      return frame(now,100-2*ask,ask)
    })
    const channel=new StopChannel(store,50,{
      tape:()=>tape,blocked:()=>false,balance:async()=>assert.fail('must not size'),book:async()=>assert.fail(),
      decide:async(_,input)=>{
        calls++
        assert.equal(input.wake,'RAPID_DROP')
        assert.equal(input.trend.leadCents,-50)
        assert.equal(input.exitAllowed,false)
        return {action:'EXIT',reason:'drop only'}
      },
    })
    await channel.step(position())
    now+=age
    await channel.step(position())
    now+=5000
    await channel.step(position())
    assert.equal(calls,age===300000 ? 1 : 0)
    assert.equal(position().state,age===300000 ? 'reviewing' : 'watching')
    assert.equal(store.review('w','1')?.target ?? null,null)
  }
})
