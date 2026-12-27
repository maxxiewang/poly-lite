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

test('growth needs four covered minutes but acceleration is advisory',()=>{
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
  for(const leads of [[10,12,14,16],[10,18,24,26]]) {
    assert.equal(leadTrend(series(leads)).route,'EXPANDING')
    assert.equal(leadTrend(series(leads)).accelerating,false)
  }
  for(const leads of [[10,10,10,10],[20,14,10,8],[-20,-18,-14,5],[0,2,6,12]]) {
    assert.equal(leadTrend(series(leads)).exitEligible,false)
  }
  assert.equal(leadTrend(series([20,14,10,8])).accelerating,true) // shrinking at a slower rate
  assert.equal(leadTrend(series([10,12,14,16])).expanding,true)
  assert.equal(leadTrend([...rows.slice(0,-1),frame(rows.at(-1)!.at,12)]).exitEligible,false)
  assert.equal(leadTrend([...rows.slice(0,10),...rows.slice(11)]).exitEligible,true)
  assert.equal(leadTrend([...rows.slice(0,10),...rows.slice(13)]).exitEligible,false)
  assert.equal(leadTrend(rows.filter((_,i)=>![2,4,6,8].includes(i))).growth.status,'low_coverage')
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
  // The legacy ask-only alert still works without bid confirmation.
  tape.frames=series(Array(30).fill(40)).map(f=>({...f,higher:{...f.higher!,bid:null}}))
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

test('large lead accepts bounded gaps but not a reversal, stale clocks or missing current bids',()=>{
  const rows=series([40])
  assert.equal(leadTrend(rows.slice(1)).exitEligible,false)
  const missing=(i:number)=>({...rows[i],higher:null,askGap:null})
  const sparse=rows.map((f,i)=>[2,5,10].includes(i)?missing(i):f)
  assert.equal(leadTrend(sparse).route,'LARGE_LEAD')
  assert.deepEqual(leadTrend(sparse).large.coverage,[75])
  assert.equal(leadTrend(sparse.map((f,i)=>i===8?missing(i):f)).large.status,'low_coverage')
  assert.equal(leadTrend(rows.map((f,i)=>i>=3&&i<=5?missing(i):f)).large.status,'clock_gap')
  const last=rows.at(-1)!
  for (const f of [missing(12),{...last,higher:{...last.higher!,bid:null}},
      {...last,higher:{...last.higher!,bid:last.holder!.bid}},frame(last.at,39.99)])
    assert.equal(leadTrend([...rows.slice(0,-1),f]).exitEligible,false)
  assert.equal(leadTrend(rows.map(f=>({...f,holder:rows[0].holder}))).exitEligible,false)
  assert.equal(leadTrend([...rows.slice(0,5),frame(start+22000,-1),...rows.slice(5)]).exitEligible,false)
  assert.equal(leadTrend(rows.flatMap(f=>Array(10).fill(f)).filter(f=>f.at%10000===0)).exitEligible,false)
})

test('rapid confirmation needs a real earlier peak, depressed ask and a matched bid lead',()=>{
  const risk=Array.from({length:7},(_,i)=>frame(start+i*5000,20,37))
  const peak=frame(start-10000,-14,57)
  const frames=[peak,...risk]
  assert.equal(leadTrend(frames).route,'CONFIRMED_DROP')
  assert.equal(leadTrend(frames.slice(0,-1)).exitEligible,false)
  assert.equal(leadTrend(risk).exitEligible,false)
  assert.equal(leadTrend([frame(start-270001,-14,57),...risk]).exitEligible,false)
  assert.equal(leadTrend(frames.map((f,i)=>i===3?frame(f.at,20,37.01):f)).exitEligible,false)
  assert.equal(leadTrend(frames.map((f,i)=>i===3?frame(f.at,19.99,37):f)).exitEligible,false)
  const partial=frames.map((f,i)=>i===3?{...f,higher:null,askGap:null}:f)
  assert.equal(leadTrend(partial).route,'CONFIRMED_DROP')
  assert.equal(leadTrend(partial.map((f,i)=>i===5?{...f,higher:null,askGap:null}:f)).exitEligible,false)
})

test('Atlanta-like drop wakes before the timer, rechecks, and locks only one half-size target',async t=>{
  const db=new Database(':memory:')
  t.after(()=>db.close())
  const store=new StopStore(db)
  store.sync('w',[{token:'1',title:'Atlanta',conditionId:'c',size:19.9888}])
  const position=()=>store.get('w','1')!
  const first = Date.parse('2026-12-26T20:20:00Z')
  let now=first
  t.mock.method(Date,'now',()=>now)
  const atlanta=marketPair('1',[{city:{id:29},date:'2026-12-26',metarRows:[],allMarkets:[
    {label:'54°F to 55°F',yesTokenId:'1',yesPrice:.37},
    {label:'52°F to 53°F',yesTokenId:'2',yesPrice:.68},
  ]}],first)
  const tape=new StopTape('1',async()=>atlanta,async()=>{
    if(now===first)return frame(now,-14,57)
    const row=frame(now,31,37)
    return now===first+15000 ? {...row,higher:null,askGap:null} : row
  })
  const wakes:string[]=[]
  const channel=new StopChannel(store,50,{
    tape:()=>tape,blocked:()=>false,book:async()=>assert.fail(),balance:async()=>19.9888,
    decide:async(_,input)=>{
      wakes.push(input.wake)
      if(wakes.length===1){
        assert.equal(input.exitAllowed,false)
        return {action:'HOLD',reason:'wait',nextCheck:'risk',reviewAfterSeconds:30,wakeOnMetar:false}
      }
      assert.equal(input.challengerDirection,'lower')
      assert.equal(input.exitAllowed,true)
      assert.equal(input.trend.route,'CONFIRMED_DROP')
      now+=5000
      await tape.sample()
      return {action:'EXIT',reason:'confirmed'}
    },
  })
  for(let i=0;i<=7;i++){
    now=first+i*5000
    await channel.step(position())
    if(i===1) assert.equal(store.review('w','1')?.due,now+120000)
  }
  assert.deepEqual(wakes,['RAPID_DROP','EXIT_READY'])
  assert.equal(position().state,'exiting')
  assert.equal(store.review('w','1')?.target,9.99)
  const events=db.prepare('SELECT id,at,event,token,details FROM weather_stop_events ORDER BY id').all() as Parameters<typeof describeEvent>[0][]
  assert.deepEqual(events.map(e=>e.event),['dsh_channel_open','dsh_hold','dsh_exit','exit_target_locked'])
  assert.equal(describeEvent(events[1]).label,'等待退出条件')
  // The missing pair and the first sample after the break are both flagged.
  assert.equal(JSON.parse(events[2].details).sampling60m.incompleteOrDiscontinuous,2)
  assert.ok(describeEvent(events[2]).rows.some(([k,v])=>k==='允许退出' && v==='急跌后领先'))
})

test('late confirmation cannot borrow another rival or replace a lost exit condition',async t=>{
  for(const change of ['overlap','lost','rival','missing']){
    const db=new Database(':memory:')
    t.after(()=>db.close())
    const store=new StopStore(db)
    store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
    const position=()=>store.get('w','1')!
    let now=start, switched=false
    const clock=t.mock.method(Date,'now',()=>now)
    const tape=new StopTape('1',async()=>switched?{...pair,higher:{label:'58°F to 59°F',yesTokenId:'3'}}:pair,async()=>{
      const row=frame(now,45,25)
      if(now===start)return frame(now,-10,45)
      if(now===start+65000 && change==='missing')return {...row,higher:null,askGap:null}
      if(now===start+65000 && change==='lost')return frame(now,45,26)
      return row
    })
    const channel=new StopChannel(store,50,{
      tape:()=>tape,blocked:()=>false,book:async()=>assert.fail(),balance:async()=>10,
      decide:async(_,input)=>{
        if(!input.exitAllowed)return {action:'HOLD',reason:'wait',nextCheck:'risk',reviewAfterSeconds:300,wakeOnMetar:false}
        assert.equal(input.trend.route,'CONFIRMED_DROP')
        for(let i=8;i<=13;i++){
          now=start+i*5000
          switched=change==='rival' && i===13
          await tape.sample()
        }
        return {action:'EXIT',reason:'confirmed'}
      },
    })
    for(let i=0;i<=7;i++){
      now=start+i*5000
      await channel.step(position())
    }
    assert.equal(store.review('w','1')?.target,change==='overlap'?5:null,change)
    assert.equal(position().state,change==='overlap'?'exiting':'reviewing',change)
    if(change!=='overlap')assert.equal(db.prepare("SELECT count(*) FROM weather_stop_events WHERE event='dsh_exit_invalidated'").pluck().get(),1)
    clock.mock.restore()
  }
})

test('flat large lead opens independently and a late bid reversal vetoes the exit',async t=>{
  const db=new Database(':memory:')
  t.after(()=>db.close())
  const store=new StopStore(db)
  store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
  const position=()=>store.get('w','1')!
  let now=start, reversed=false
  t.mock.method(Date,'now',()=>now)
  const tape=new StopTape('1',async()=>pair,async()=>{
    const f=frame(now,50,24)
    return reversed ? {...f,higher:{...f.higher!,bid:20}} : f
  })
  const wakes:string[]=[]
  const channel=new StopChannel(store,50,{
    tape:()=>tape,blocked:()=>false,book:async()=>assert.fail(),balance:async()=>assert.fail(),
    decide:async(_,input)=>{
      wakes.push(input.wake)
      assert.equal(input.exitAllowed,true)
      assert.equal(input.trend.route,'LARGE_LEAD')
      if(wakes.length===1)
        return {action:'HOLD',reason:'wait',nextCheck:'risk',reviewAfterSeconds:600,wakeOnMetar:false}
      now+=5000;reversed=true;await tape.sample()
      return {action:'EXIT',reason:'confirmed'}
    },
  })
  for(let i=0;i<=24;i++){
    now=start+i*5000
    await channel.step(position())
    if(i===12)assert.equal(store.review('w','1')?.due,now+60000)
  }
  assert.deepEqual(wakes,['LARGE_LEAD','timer'])
  assert.equal(position().state,'reviewing')
  assert.equal(store.review('w','1')?.target,null)
  assert.equal(db.prepare("SELECT count(*) FROM weather_stop_events WHERE event='dsh_exit_invalidated'").pluck().get(),1)
})
