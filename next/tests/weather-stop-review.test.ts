import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { StopChannel } from '../weather-stop-loss/channel'
import { StopTape, history60m } from '../weather-stop-loss/history'
import { marketPair, readFrame, reportClock, type Frame } from '../weather-stop-loss/market'
import { decision, marketWake, reviewInput, type Appointment, type Decision } from '../weather-stop-loss/review'
import { StopStore } from '../weather-stop-loss/store'

const start = Date.parse('2026-12-10T14:58:00Z')
const card = { city:{id:23},date:'2026-12-10',metarRows:[{observedAtUtc:'2026-12-10T14:50:00Z',tempC:99}],
  allMarkets:[{label:'66–67°F',yesTokenId:'3',yesPrice:.03}, {label:'62–63°F',yesTokenId:'1',yesPrice:.62},
    {label:'64-65°F',yesTokenId:'2',yesPrice:.35}],
  taf:'weather-secret',yesPrice:.77 }
const pair = marketPair('1',[card],start)
function frame(at: number, ask = 62, high = 35): Frame {
  return { at, holder:{at,ask,bid:ask-2,spread:2},higher:{at,ask:high,bid:high-1,spread:1},askGap:ask-high }
}
const hold: Decision = { action:'HOLD',reason:'等待修复',reviewAfterSeconds:30,nextCheck:'检查领先差距',
  wakeOnMetar:false,marketWatches:[{type:'ASK_GAP',maxCents:10}] }

const atlanta = {city:{id:29},date:'2026-12-15',metarRows:[],allMarkets:[
  {label:'60-61°F',yesTokenId:'1',yesPrice:.154},
  {label:'62-63°F',yesTokenId:'2',yesPrice:.017},
  {label:'58-59°F',yesTokenId:'3',yesPrice:.83},
]}
const atlantaAt = Date.parse('2026-12-15T07:29:13Z')
const lowerPair = marketPair('1',[atlanta],atlantaAt)

test('Atlanta 60–61°F compares with the stronger 58–59°F and sends only the two CLOB quotes',async t=>{
  t.mock.method(Date,'now',()=>atlantaAt)
  const current = await readFrame(lowerPair, async markets=>{
    assert.deepEqual(markets.map(m=>m.yesTokenId),['1','3'])
    return new Map(markets.map(({label,yesTokenId},i)=>[yesTokenId!,{token:yesTokenId!,label,at:atlantaAt,
      bid:i ? 83 : 15.2,ask:i ? 84 : 15.6,bidSize:null,askSize:null}]))
  })
  const input = reviewInput(lowerPair,current,[current],'timer',{reason:null,appointment:null})
  assert.equal(input.holding,'60-61°F')
  assert.equal(input.challenger,'58-59°F')
  assert.equal(input.challengerDirection,'lower')
  assert.equal(input.current.higher?.ask,84)
  assert.equal(input.current.askGap,-68.4)
  assert.equal(input.weather.crossRisk,false)
  assert.doesNotMatch(JSON.stringify(input),/62-63°F|yesPrice/)
})

test('San Francisco "54°F to 55°F" supplies both books and fresh weather to the review',async t=>{
  const at=Date.parse('2026-12-22T23:37:03Z')
  t.mock.method(Date,'now',()=>at)
  const sf={city:{id:37},date:'2026-12-22',metarRows:[{observedAtUtc:'2026-12-22T22:56:00Z',tempC:12.8}],
    allMarkets:[
      {label:'54°F to 55°F',yesTokenId:'1',yesPrice:.32},
      {label:'56°F to 57°F',yesTokenId:'2',yesPrice:.6},
      {label:'53°F or below',yesTokenId:'3',yesPrice:.08},
    ]}
  const obs={station:'KSFO',observedAt:at-300000,receivedAt:at-150000,wholeC:13}
  const resolved=marketPair('1',[sf],at,()=>obs)
  assert.equal(resolved.gap,null)
  const tape=new StopTape('1',async()=>resolved,p=>readFrame(p,async markets=>{
    assert.deepEqual(markets.map(m=>m.yesTokenId),['1','2'])
    return new Map(markets.map(({label,yesTokenId},i)=>[yesTokenId!,{token:yesTokenId!,label,at,
      bid:i ? 58 : 28,ask:i ? 62 : 36,bidSize:null,askSize:null}]))
  }))
  const current=await tape.sample()
  const input=reviewInput(resolved,current,tape.frames,'timer',{reason:null,appointment:null},tape.madisHistory())
  assert.equal(input.challenger,'56°F to 57°F')
  assert.equal(input.challengerDirection,'higher')
  assert.equal(input.current.askGap,-26)
  assert.equal(input.history60m.leaderTimeline[0].leader,'higher')
  assert.equal(input.weather.metar?.rounded,55)
  assert.deepEqual(input.weather.madis,obs)
  assert.deepEqual(input.weather.madisHistory,[obs])
})

test('invalid ranges remain distinct from a missing holder and cannot supply a competitor',()=>{
  for (const label of ['54°C to 55°F','55°F to 54°F','54°F to 55°F or higher']) {
    const invalid=marketPair('1',[{...atlanta,allMarkets:[{label,yesTokenId:'1'},atlanta.allMarkets[1]]}],atlantaAt)
    assert.equal(invalid.higher,null)
    assert.equal(invalid.gap,'无法解析持仓档位温度范围')
  }
  assert.equal(marketPair('1',[]).gap,'持仓档位资料缺失')
})

test('rank all available alternative YES buckets in the same event, including open-ended ranges',()=>{
  assert.equal(pair.higher?.yesTokenId,'2')
  assert.equal(pair.challengerDirection,'higher')
  const resolve = (...labels:string[])=>marketPair('1',[{...card,allMarkets:labels.map((label,i)=>({label,yesTokenId:String(i+1),yesPrice:.3}))}])
  assert.equal(resolve('-2°C or below','-1°C','0°C').higher?.label,'-1°C')
  assert.equal(resolve('−3–−2°C','-1°C or higher').higher?.yesTokenId,'2')
  assert.equal(resolve('18°C','19°F','20°C').higher?.label,'20°C')
  assert.equal(resolve('18°C or higher','17°C').higher?.label,'17°C')
  const ranked = marketPair('1',[{...card,allMarkets:[...card.allMarkets,
    {label:'68°F or higher',yesTokenId:'4',yesPrice:.5}]}])
  assert.equal(ranked.higher?.label,'68°F or higher')
  assert.equal(ranked.challengerDirection,'higher')
  assert.equal(marketPair('1',[{...atlanta,allMarkets:atlanta.allMarkets.map(m=>({
    ...m,acceptingOrders:m.yesTokenId!=='3'}))}]).higher?.yesTokenId,'2')
  assert.equal(resolve('18°C','19°C','19°C').higher,null)
  assert.equal(resolve('18°C or higher','19°C').higher,null)
  assert.equal(marketPair('1',[card,atlanta]).higher,null)
  assert.equal(marketPair('1',[{...card,allMarkets:[card.allMarkets[1],
    {label:'60-61°F',yesTokenId:'3',yesPrice:null},{label:'66-67°F',yesTokenId:null,yesPrice:.95},
    {label:'68-69°F',yesTokenId:'4',yesPrice:NaN}]}]).higher,null)
  assert.equal(marketPair('1',[]).higher,null)
  assert.equal(marketPair('1',[{...card,allMarkets:card.allMarkets.map(m=>({...m,acceptingOrders:false}))}]).higher,null)
})

test('UTC report schedule crosses the hour and the model receives only the pair and clock',()=>{
  const clock = reportClock(pair,start)
  assert.equal(clock.nextExpectedReportUtc,'2026-12-10T15:20:00.000Z')
  assert.equal(clock.secondsToNextReport,1320)
  const input = reviewInput(pair,frame(start),[frame(start)],'timer',{reason:null,appointment:null})
  assert.doesNotMatch(JSON.stringify(input),/tempC|yesPrice|weather-secret|66–67|bidSize|askSize|volume|liquidity/)
  assert.equal(reportClock(marketPair('1',[]),start).secondsToNextReport,null)
})

test('entry book sampler supplies only fresh price levels in cents and excludes stale challenger',async t=>{
  t.mock.method(Date,'now',()=>start)
  const f = await readFrame(pair,async markets=>{
    assert.deepEqual(markets.map(x=>x.yesTokenId),['1','2'])
    return new Map(markets.map((m,i)=>[m.yesTokenId!,{token:m.yesTokenId!,label:m.label,bid:50,ask:53,
      at:start-i*5001,bidSize:600,askSize:200}]))
  })
  assert.deepEqual(f.holder,{at:start,bid:50,ask:53,spread:3})
  assert.equal(f.higher,null)
  assert.equal(f.askGap,null)
})

test('one-hour windows retain intrabin crashes, gaps, reversals and extrema',()=>{
  const rows = [frame(start-3600000,99),frame(start-1200000,90),frame(start-3500,35,60),frame(start,84,13)]
  const h = history60m(rows,start)
  assert.deepEqual(h.windows.map(w=>w.samples.length),[45,24,36])
  assert.equal(h.samples,3)
  assert.deepEqual(h.askExtrema.holder.low,[35,start-3500])
  assert.deepEqual(h.askExtrema.holder.high,[90,start-1200000])
  assert.deepEqual(h.windows[2].samples.at(-1)?.[0],[84,82,35,84,33,82])
  assert.equal(h.lastSwitchAt,start)
  assert.equal(h.incompleteOrDiscontinuous,1)
  assert.equal(h.windows[1].samples.every(v=>v===null),true)
})

test('only HOLD or EXIT are accepted, with bounded second timers and typed watch conditions',()=>{
  assert.equal(decision.safeParse(hold).success,true)
  for(const bad of [{...hold,reviewAfterSeconds:0},{...hold,reviewAfterSeconds:1.2},
    {...hold,marketWatches:[{type:'ASK_GAP',maxCents:130}]},{action:'SHIFT'},{action:'EXIT',reason:'ok',percent:100}])
    assert.equal(decision.safeParse(bad).success,false)
})

test('all five watches respect identity, new observations and uninterrupted elapsed quote time',()=>{
  const plan:Appointment = { at:start,nextCheck:'check',higherToken:'2',baseline:frame(start),marketWatches:[] }
  function wake(w: Appointment['marketWatches'][number], frames:Frame[], token='2') {
    return marketWake({...plan,marketWatches:[w]},frames,token)
  }
  const low = frame(start+3000,44,55)
  assert.ok(wake({type:'HOLDER_ASK_BELOW',cents:44},[low]))
  assert.ok(wake({type:'HOLDER_ASK_ABOVE',cents:80},[frame(start+3000,80)]))
  assert.ok(wake({type:'HIGHER_ASK_ABOVE',cents:55},[low]))
  assert.ok(wake({type:'ASK_GAP',maxCents:0},[low]))
  assert.equal(wake({type:'ASK_GAP',maxCents:0},[low],'3'),'CHALLENGER_CHANGED')
  assert.equal(wake({type:'ASK_GAP',maxCents:0},[{...low,higher:null,askGap:null}],'3'),null)
  assert.equal(wake({type:'HOLDER_ASK_BELOW',cents:70},[low]),null)
  const watch = {type:'HIGHER_LEADS' as const,holdSeconds:5}
  assert.equal(wake(watch,[low,{...low,at:start+8000}]),null)
  assert.equal(wake(watch,[low,frame(start+14000,40,55)]),null)
  assert.equal(wake(watch,[low,frame(start+5000),frame(start+8000,40,55)]),null)
  assert.ok(wake(watch,[low,frame(start+8000,40,55)]))
})

test('old reviews survive migration and an EXIT without an accelerating lead is rejected',async t=>{
  const db = new Database(':memory:')
  t.after(()=>db.close())
  db.exec(`CREATE TABLE weather_stop_reviews(wallet TEXT,token TEXT,due INTEGER DEFAULT 0,metar TEXT,reason TEXT,percent REAL,target REAL,PRIMARY KEY(wallet,token));
    INSERT INTO weather_stop_reviews(wallet,token,due) VALUES('w','1',123)`)
  const store = new StopStore(db)
  assert.equal(store.review('w','1')?.due,123)
  assert.equal(store.review('w','1')?.appointment,null)
  store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
  const position=()=>store.get('w','1')!
  let now=start, ask=89, higher=8, calls=0
  t.mock.method(Date,'now',()=>now)
  const tape = new StopTape('1',async()=>pair,async()=>frame(now,ask,higher))
  const channel = new StopChannel(store,50,{
    tape:()=>tape, blocked:()=>false,balance:async()=>10,
    book:async()=>({bid:.3,ask:ask/100,tick:.01,minSize:1,at:now}),
    decide:async(_,input)=>{
      calls++
      if(calls===1) {
        assert.equal(input.wake,'RAPID_DROP')
        assert.equal(input.history60m.askExtrema.holder.high?.[0],89)
        return hold
      }
      assert.equal(input.wake,'ASK_GAP')
      assert.equal(input.prior.latest?.nextCheck,hold.nextCheck)
      now+=3000;ask=86;higher=12
      channel.sample(()=>assert.fail())
      await tape.sample()
      assert.equal(input.exitAllowed,false)
      return {action:'EXIT',reason:'exit'}
    },
  })
  channel.sync([position()])
  await tape.sample()
  now+=3000;ask=65;higher=30;await channel.step(position())
  assert.equal(calls,1) // 89 → 65 triggers the rapid drop immediately
  assert.equal(store.review('w','1')?.due,now+30000)
  assert.equal(new StopStore(db).review('w','1')?.appointment?.nextCheck,hold.nextCheck)
  now+=3000;ask=48;higher=50;await channel.step(position())
  assert.equal(calls,2)
  assert.equal(position().state,'reviewing')
  assert.equal(store.review('w','1')?.target,null)
  assert.equal(db.prepare("SELECT count(*) FROM weather_stop_events WHERE event='dsh_exit_invalidated'").pluck().get(),1)
})

test('real entry sampler converts REST decimals without leaking quantities or querying a third token', async t=>{
  const tokens:string[] = []
  t.mock.method(globalThis,'fetch',async (url:URL)=>{
    const token = url.searchParams.get('token_id')!
    tokens.push(token)
    const price = token === '1' ? '0.625' : '0.345'
    return Response.json({asset_id:token,market:'test',timestamp:String(Date.now()),min_order_size:'1',tick_size:'0.001',
      bids:[{price:'0.3',size:'888'}],asks:[{price,size:'999'}]})
  })
  const f = await readFrame(pair)
  assert.deepEqual(tokens.sort(),['1','2'])
  assert.equal(f.holder?.ask,62.5)
  assert.equal(f.higher?.spread,4.5)
  assert.equal(f.askGap,28)
  assert.doesNotMatch(JSON.stringify(f),/size|volume/i)
})

test('a short-lived crossing during HOLD analysis schedules another look even after recovery',async t=>{
  const db = new Database(':memory:')
  t.after(()=>db.close())
  const store = new StopStore(db)
  store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
  store.save({...store.get('w','1')!,state:'reviewing'})
  db.prepare("INSERT INTO weather_stop_reviews(wallet,token) VALUES('w','1')").run()
  let now=start, price=62, calls=0
  t.mock.method(Date,'now',()=>now)
  const tape = new StopTape('1',async()=>pair,async()=>frame(now,price,97-price))
  const channel = new StopChannel(store,50,{
    tape:()=>tape,blocked:()=>false,balance:async()=>assert.fail(),book:async()=>assert.fail(),
    decide:async(_,input)=>{
      calls++
      if(calls===1) {
        now+=3000;price=42;await tape.sample()
        now+=3000;price=62;await tape.sample()
      } else assert.equal(input.wake,'timer')
      return hold
    },
  })
  const step = ()=>channel.step(store.get('w','1')!)
  await step()
  assert.equal(store.review('w','1')?.due,now)
  await step()
  assert.equal(calls,2)
  now+=29999;await step();assert.equal(calls,2)
  now++;await step();assert.equal(calls,3)
})

test('switching challengers preserves held prices, resets opponent history and refreshes only active HOLD reviews',async t=>{
  const db = new Database(':memory:')
  t.after(()=>db.close())
  const store = new StopStore(db)
  store.sync('w',[{token:'1',title:'Atlanta',conditionId:'c',size:8.8}])
  const upperPair = marketPair('1',[{...atlanta,allMarkets:atlanta.allMarkets.map(m=>({
    ...m,yesPrice:m.yesTokenId==='2' ? .15 : .02}))}],atlantaAt)
  let now=atlantaAt, rival=upperPair, ask=83
  t.mock.method(Date,'now',()=>now)
  const tape = new StopTape('1',async()=>rival,async()=>frame(now,ask,rival===upperPair ? 17 : 84))
  const reviews:string[]=[]
  const channel = new StopChannel(store,50,{
    tape:()=>tape,blocked:()=>false,balance:async()=>assert.fail('no automatic EXIT'),
    book:async()=>({bid:(ask-1)/100,ask:ask/100,tick:.001,minSize:5,at:now}),
    decide:async(_,input)=>{
      reviews.push(input.wake)
      assert.equal(input.prior.latest,null)
      if(reviews.length===1) {
        assert.equal(input.challenger,'62-63°F')
        // Rival changes while the model is still considering the old pair.
        now+=3000; rival=lowerPair; await tape.sample()
      } else if(reviews.length===2) {
        assert.equal(input.challenger,'58-59°F')
        assert.equal(input.history60m.askExtrema.holder.high?.[0],83)
        assert.equal(input.history60m.askExtrema.higher.low?.[0],84)
        assert.equal(input.history60m.leadingSeconds,0)
      }
      return {...hold,reviewAfterSeconds:600}
    },
  })
  const step=()=>channel.step(store.get('w','1')!)
  await step()
  now+=3000; rival=lowerPair; await step()
  assert.equal(reviews.length,0)
  now+=3000; rival=upperPair; ask=63; await step()
  assert.deepEqual(reviews,['RAPID_DROP'])
  const first=JSON.parse(String(db.prepare("SELECT details FROM weather_stop_events WHERE event='dsh_hold'").pluck().get()))
  assert.equal(first.crossed,'CHALLENGER_CHANGED')
  assert.equal(first.lostLead,false)
  assert.equal(first.afterChallenger,'58-59°F')
  assert.equal(store.review('w','1')?.due,now)
  await step()
  assert.equal(store.review('w','1')?.appointment?.challenger,'58-59°F')
  now+=3000; await step()
  now+=3000; rival=upperPair; await step()
  assert.deepEqual(reviews,['RAPID_DROP','timer','CHALLENGER_CHANGED'])
  assert.equal(store.review('w','1')?.appointment?.higherToken,'2')
  assert.equal(store.review('w','1')?.target,null)
})

test('temporary metadata gaps break continuity but retain observed holder history',async()=>{
  let now=start
  const tape=new StopTape('1',async()=>now===start+2500 ? marketPair('1',[]) : pair,
    async p=>p.higher ? frame(now) : {...frame(now),higher:null,askGap:null})
  await tape.sample()
  now+=2500;await tape.sample()
  now+=2500;await tape.sample()
  const h=history60m(tape.frames,now)
  assert.equal(h.samples,3)
  assert.equal(h.leadingSeconds,0)
  assert.equal(h.leaderTimeline[1].leader,'unknown')
})

test('US MADIS uses rounding uncertainty, station identity, freshness and local date',()=>{
  const at=Date.parse('2026-12-14T21:20Z')
  const chicago={city:{id:30},date:'2026-12-14',metarRows:[],allMarkets:[{label:'34–35°F',yesTokenId:'1'}]}
  const obs={station:'KORD',observedAt:at-300000,receivedAt:at-150000,wholeC:2}
  const risk=(row=obs)=>marketPair('1',[chicago],at,()=>row).weather.crossRisk
  assert.equal(risk(),true)
  assert.equal(risk({...obs,wholeC:1}),false)
  assert.equal(risk({...obs,station:'KATL'}),false)
  assert.equal(risk({...obs,observedAt:at-901000}),false)
  assert.equal(risk({...obs,receivedAt:at+1}),false)
  assert.equal(marketPair('1',[{...chicago,date:'2026-12-13'}],at,()=>obs).weather.crossRisk,false)
  assert.equal(marketPair('1',[chicago],at,()=>null).weather.crossRisk,false)
})

test('Qingdao, Chongqing and Panama City keep in-bucket observations as context without waking before the hour',async t=>{
  let now=Date.parse('2026-12-14T06:49:55Z')
  t.mock.method(Date,'now',()=>now)
  for (const id of [49,6,47]) {
    now=Date.parse('2026-12-14T06:49:55Z')
    const local={city:{id},date:'2026-12-14',metarRows:[{observedAtUtc:'2026-12-14T06:00Z',tempC:28}],
      allMarkets:[{label:'28°C',yesTokenId:'1'}]}
    const resolve=async()=>marketPair('1',[local],now,()=>assert.fail('non US'))
    assert.equal(marketPair('1',[{...local,dataQuality:{metarStaleFallback:true}}],now).weather.metar,null)
    const db=new Database(':memory:')
    t.after(()=>db.close())
    const store=new StopStore(db)
    store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
    const wakes:string[]=[]
    const channel=new StopChannel(store,50,{
      tape:()=>new StopTape('1',resolve,async()=>frame(now,90,8)),blocked:()=>false,balance:async()=>assert.fail(),
      book:async()=>({bid:.88,ask:.9,tick:.01,minSize:1,at:now}),
      decide:async(_,input)=>{wakes.push(input.wake);return hold},
    })
    const step=()=>channel.step(store.get('w','1')!)
    await step()
    assert.deepEqual(wakes,[])
    now+=5000;await step()
    now+=3000;await step()
    assert.deepEqual(wakes,[])
    assert.equal(store.get('w','1')?.state,'watching')
    const input=reviewInput(await resolve(),frame(now),[frame(now)],'timer',{reason:null,appointment:null})
    assert.equal(input.weather.metar?.celsius,28)
    assert.equal(input.clock.secondsToNextReport,597)
  }
})

test('MADIS stays available as context while only a 20 cent drop opens or interrupts review',async t=>{
  let now=Date.parse('2026-12-14T21:20Z'), ask=92
  t.mock.method(Date,'now',()=>now)
  const chicago={city:{id:30},date:'2026-12-14',metarRows:[],allMarkets:[{label:'34–35°F',yesTokenId:'1'}]}
  const obs={station:'KORD',observedAt:now-300000,receivedAt:now-150000,wholeC:2}
  const db=new Database(':memory:')
  t.after(()=>db.close())
  const store=new StopStore(db)
  store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
  const wakes:string[]=[]
  const windows:number[][]=[]
  const channel=new StopChannel(store,50,{
    tape:()=>new StopTape('1',async()=>marketPair('1',[chicago],now,()=>obs),async()=>frame(now,ask,6)),
    blocked:()=>false,balance:async()=>assert.fail(),book:async()=>({bid:.9,ask:ask/100,tick:.01,minSize:1,at:now}),
    decide:async(_,input)=>{
      wakes.push(input.wake)
      windows.push(input.weather.madisHistory.map(row=>row.observedAt))
      return {...hold,reviewAfterSeconds:600}
    },
  })
  const step=()=>channel.step(store.get('w','1')!)
  await step()
  now+=5000;await step()
  now+=5000;ask=73;await step()
  now+=6000;await step()
  assert.deepEqual(wakes,[])
  now+=3000;ask=72;await step()
  now+=3000;await step()
  assert.deepEqual(wakes,['RAPID_DROP'])
  now+=60000;obs.observedAt+=60000;obs.receivedAt+=60000;await step()
  assert.deepEqual(wakes,['RAPID_DROP'])
  now+=3000;ask=52;await step()
  assert.deepEqual(wakes,['RAPID_DROP','RAPID_DROP'])
  const first=obs.observedAt-60000
  assert.deepEqual(windows,[[first],[first,obs.observedAt]])
  assert.equal(store.review('w','1')?.target,null)
})

test('MADIS review context excludes stale data and keeps each market day separate',async()=>{
  let now=Date.parse('2026-12-14T21:20Z')
  let date='2026-12-14'
  let available=true
  const tape=new StopTape('1',async()=>marketPair('1',[{city:{id:30},date,metarRows:[],
    allMarkets:[{label:'34–35°F',yesTokenId:'1'}]}],now,station=>available
      ? {station,observedAt:now-300000,receivedAt:now-150000,wholeC:2} : null),async()=>frame(now,80,17))
  const sample=async()=>{
    const current=await tape.sample()
    return reviewInput(tape.pair!,current,tape.frames,'timer',{reason:null,appointment:null},tape.madisHistory()).weather
  }
  const first=await sample()
  assert.equal(first.madisHistory.length,1)
  available=false
  now+=1200000
  assert.deepEqual((await sample()).madisHistory,[])
  available=true
  now+=2400000
  assert.equal((await sample()).madisHistory.length,1)
  now=Date.parse('2026-12-15T05:55Z')
  await sample()
  date='2026-12-15'
  now+=600000
  const next=await sample()
  assert.deepEqual(next.madisHistory,[next.madis])
  assert.equal(first.madisHistory[0].observedAt,Date.parse('2026-12-14T21:15Z'))
})

test('manual stop clears appointments and survives sync until the position leaves',t=>{
  const db=new Database(':memory:')
  t.after(()=>db.close())
  const store=new StopStore(db)
  const positions=[{token:'1',title:'test',conditionId:'c',size:10}]
  store.sync('w',positions)
  const p=store.get('w','1')!
  assert.equal(store.endReview('w','1',p.updated_at-1),false)
  for (const state of ['sizing','exiting','submitting','reconciling','unknown'] as const) {
    store.save({...p,state})
    assert.equal(store.endReview('w','1',store.get('w','1')!.updated_at),false)
  }
  store.save({...p,state:'paused'})
  db.prepare("INSERT INTO weather_stop_reviews(wallet,token,due) VALUES ('w','1',123)").run()
  const version=store.get('w','1')!.updated_at
  assert.equal(store.endReview('w','1',version),true)
  assert.equal(store.endReview('w','1',version),false)
  new StopStore(db).sync('w',positions)
  assert.equal(store.get('w','1')?.state,'done')
  assert.equal(store.review('w','1'),undefined)
  assert.deepEqual(db.prepare("SELECT count(*) AS n FROM weather_stop_events WHERE event='manual_review_ended'").get(),{n:1})
  store.sync('w',[])
  store.sync('w',positions)
  assert.equal(store.get('w','1')?.state,'watching')
})

test('manual stop wins over an in-flight EXIT decision',async t=>{
  t.mock.method(Date,'now',()=>start)
  const db=new Database(':memory:')
  t.after(()=>db.close())
  const store=new StopStore(db)
  store.sync('w',[{token:'1',title:'test',conditionId:'c',size:10}])
  store.save({...store.get('w','1')!,state:'reviewing'})
  db.prepare("INSERT INTO weather_stop_reviews(wallet,token) VALUES ('w','1')").run()
  const p=store.get('w','1')!
  const channel=new StopChannel(store,50,{
    tape:()=>new StopTape('1',async()=>pair,async()=>frame(start)),
    blocked:()=>false,balance:async()=>assert.fail(),book:async()=>assert.fail(),
    decide:async()=>{
      assert.equal(store.endReview('w','1',p.updated_at),true)
      return {action:'EXIT',reason:'late'}
    },
  })
  await channel.step(p)
  await channel.step(p)
  assert.equal(store.get('w','1')?.note,'manual_review_ended')
  assert.equal(store.review('w','1'),undefined)
})
