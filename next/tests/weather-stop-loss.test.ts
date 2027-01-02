import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { StopStore } from '../weather-stop-loss/store'
import { StopEngine, type StopDependencies } from '../weather-stop-loss/engine'
import { parseBook, weatherYes } from '../weather-stop-loss/logic'
import { StopTape } from '../weather-stop-loss/history'
import { marketPair } from '../weather-stop-loss/market'
import { claimStopProcess } from '../weather-stop-loss/process-lock'

function setup(overrides: Partial<StopDependencies> = {}) {
  const db = new Database(':memory:'), store = new StopStore(db), wallet = 'wallet', token = 'token'
  store.initialize(wallet,[{ token,conditionId:'condition',title:'test',size:10 }])
  store.db.prepare('INSERT INTO weather_stop_reviews(wallet,token,target) VALUES(?,?,?)').run(wallet,token,10)
  store.save({...store.get(wallet,token)!,state:'exiting'})
  const calls: { shares:number; floor:number }[] = []
  const deps: StopDependencies = {
    book:async () => ({ bid:.30,tick:.001,minSize:1,at:Date.now() }),balance:async () => 10,openOrders:async () => [],blocked:() => false,
    sell:async (_,shares,floor,attempt) => { store.acquire(wallet,token,'stop',attempt); calls.push({ shares,floor }); return { orderId:'id' } },
    reconcile:async () => ({ terminal:true,filled:10 }),...overrides,
  }
  return { db,store,wallet,token,calls,deps,engine:new StopEngine(store,deps),position:() => store.get(wallet,token)! }
}
test('best ask parsing distinguishes missing asks and rejects stale/future/malformed books',() => {
  const raw = { asset_id:'t',timestamp:'10000',asks:[{ price:'.75',size:'5' }],bids:[{ price:'.30',size:'4' }],tick_size:'.001',min_order_size:'1' }
  assert.equal(parseBook(raw,'t',10000).ask,.75)
  assert.equal(parseBook({ ...raw,asks:[] },'t',10000).ask,null)
  assert.throws(() => parseBook(raw,'t',16000),/stale/)
  assert.throws(() => parseBook(raw,'t',8000),/stale/)
  assert.throws(() => parseBook({ ...raw,bids:[{ price:'NaN',size:'4' }] },'t',10000),/invalid_bid/)
  assert.throws(() => parseBook(raw,'different',10000),/invalid_book/)
})
test('only weather YES is eligible, snapshot never grows on restart',() => {
  assert.equal(weatherYes({ outcome:'Yes',eventSlug:'highest-temperature-in-milan-on-september-9-2026',size:5 }),true)
  assert.equal(weatherYes({ outcome:'No',eventSlug:'highest-temperature-in-milan-on-september-9-2026',size:5 }),false)
  const s=setup(); assert.equal(s.store.initialize(s.wallet,[{ token:'new',conditionId:'c',title:'new',size:2 }]),false)
  assert.equal(s.store.positions(s.wallet).length,1);s.db.close()
})
test('confirmed exit executes at current bid, terminal fill completes only after reconciliation',async () => {
  const s=setup();await s.engine.step(s.wallet,s.token)
  assert.deepEqual(s.calls,[{ shares:10,floor:.30 }]);assert.equal(s.position().state,'reconciling')
  await new StopEngine(s.store,s.deps).step(s.wallet,s.token)
  assert.equal(s.position().state,'done');assert.equal(s.position().remaining,0);assert.equal(s.store.lock(s.wallet,s.token),undefined);s.db.close()
})
test('partial fill resumes only the remaining target after restart',async () => {
  const s=setup({reconcile:async()=>({terminal:true,filled:4})})
  await s.engine.step(s.wallet,s.token);await s.engine.step(s.wallet,s.token)
  assert.equal(s.position().remaining,6)
  await new StopEngine(s.store,s.deps).step(s.wallet,s.token)
  assert.equal(s.calls[1].shares,6);s.db.close()
})
test('timeout and restart without order ID do not repeat submission',async () => {
  let calls=0
  const s=setup({ sell:async () => { calls++;throw new Error('timeout') } })
  await s.engine.step(s.wallet,s.token);assert.equal(s.position().state,'unknown')
  await new StopEngine(s.store,s.deps).step(s.wallet,s.token);assert.equal(calls,1);s.db.close()
})
test('crash in submitting and malformed success stay unknown',async () => {
  const s=setup({ sell:async () => ({ success:true }) });await s.engine.step(s.wallet,s.token);assert.equal(s.position().state,'unknown')
  s.store.save({ ...s.position(),state:'submitting' });await s.engine.step(s.wallet,s.token);assert.equal(s.position().state,'unknown');s.db.close()
})
test('open, unknown-fill and excessive-fill orders cannot release the execution lock',async () => {
  const s=setup();await s.engine.step(s.wallet,s.token)
  s.deps.reconcile=async () => ({ terminal:false,filled:0 });await s.engine.step(s.wallet,s.token);assert.ok(s.store.lock(s.wallet,s.token))
  s.deps.reconcile=async () => ({ terminal:true,filled:null });await s.engine.step(s.wallet,s.token);assert.ok(s.store.lock(s.wallet,s.token))
  s.deps.reconcile=async () => ({ terminal:true,filled:20 });await assert.rejects(s.engine.step(s.wallet,s.token),/invalid_fill/);s.db.close()
})
test('explicit rejection permits retry, empty books and external orders prevent selling',async () => {
  let calls=0
  const s=setup({ sell:async () => { calls++;const e=new Error('rejected');e.name='RequestRejectedError';throw e } })
  await s.engine.step(s.wallet,s.token);assert.equal(s.position().state,'exiting')
  s.deps.openOrders=async () => [{}];await s.engine.step(s.wallet,s.token);assert.equal(calls,1)
  s.deps.book=async () => ({ bid:null,tick:.01,minSize:1,at:Date.now() });await s.engine.step(s.wallet,s.token);assert.equal(calls,1);s.db.close()
})
test('manual control, zero balance, minimum size and position cap are respected',async () => {
  const s=setup({ blocked:() => true });await s.engine.step(s.wallet,s.token);assert.equal(s.calls.length,0)
  s.deps.blocked=() => false;s.deps.balance=async () => 0;await s.engine.step(s.wallet,s.token);assert.equal(s.position().note,'no_sellable_balance')
  s.deps.balance=async () => .5;await s.engine.step(s.wallet,s.token);assert.equal(s.position().note,'remaining_below_market_minimum')
  s.deps.balance=async () => 20;await s.engine.step(s.wallet,s.token);assert.equal(s.calls[0].shares,10);s.db.close()
})
test('shared gate blocks Hermes and buys; atomic claim permits only one sell attempt',() => {
  const s=setup();assert.throws(() => s.store.acquire(s.wallet,s.token,'external'),/owned_asset/)
  s.store.save({ ...s.position(),state:'exiting' });const p=s.store.claimAttempt(s.position(),10)!;assert.ok(p)
  assert.equal(s.store.claimAttempt(p,10),null)
  s.store.acquire(s.wallet,s.token,'stop',p.attempt!);assert.throws(() => s.store.acquire(s.wallet,s.token,'stop',p.attempt!),/locked/);s.db.close()
})
test('process lock cannot expire under a slow live worker, dead same-host process is recoverable',() => {
  const db=new Database(':memory:');claimStopProcess(db,'w',1,'host',() => false)
  assert.throws(() => claimStopProcess(db,'w',2,'host',() => true),/already_running/)
  assert.throws(() => claimStopProcess(db,'w',2,'other-host',() => false),/already_running/)
  claimStopProcess(db,'w',2,'host',() => false);db.close()
})

test('legacy unknown Hermes order blocks stop instead of racing a prior submission',async () => {
  const s=setup();s.db.exec("CREATE TABLE hermes_trading_order_requests(token_id TEXT,status TEXT); INSERT INTO hermes_trading_order_requests VALUES ('token','UNKNOWN')")
  await s.engine.step(s.wallet,s.token);assert.equal(s.calls.length,0);assert.equal(s.position().note,'external_order_history_unknown');s.db.close()
})

// Four consecutive one-minute medians of 10, 12, 16 and 22 cents.
async function acceleratingTape(token:string, end:number, metar='') {
  let at=end-240000
  const tape=new StopTape(token,async()=>({...marketPair(token,[]),latestMetar:metar,
    higher:{label:'21°C',yesTokenId:'2'},gap:null}),async()=>{
    const lead=[10,12,16,22][Math.max(0,3-Math.floor((end-at)/60000))]
    return {at,holder:{at,ask:40,bid:38,spread:2},higher:{at,ask:40+lead,bid:38+lead,spread:2},askGap:-lead}
  })
  for (;at<=end;at+=5000) await tape.sample()
  return tape
}

test('rapid drop, persistent HOLD and METAR appointment, eligible EXIT and one percentage target',async t=>{
  const { StopChannel } = await import('../weather-stop-loss/channel')
  const s=setup()
  s.db.exec('DELETE FROM weather_stop_reviews')
  s.store.save({...s.position(),state:'watching'})
  let now=1_000_000, ask=60, calls=0
  t.mock.method(Date,'now',()=>now)
  let tape=new StopTape(s.token,async()=>({...marketPair(s.token,[]),latestMetar:'A',
    higher:{label:'21°C',yesTokenId:'2'},gap:null}),async()=>({at:now,
    holder:{at:now,ask,bid:38,spread:ask-38},higher:{at:now,ask:50,bid:48,spread:2},askGap:ask-50}))
  const deps={...s.deps,tape:()=>tape,
    decide:async()=> ++calls===1 ? {action:'HOLD' as const,reviewAfterSeconds:600,nextCheck:'watch',wakeOnMetar:true,reason:'wait'}
      : {action:'EXIT' as const,reason:'new report and accelerating lead'}}
  let channel=new StopChannel(s.store,80,deps)
  await channel.step(s.position());assert.equal(calls,0)
  now+=6000;await channel.step(s.position());assert.equal(calls,0)
  ask=40;now+=3000;await channel.step(s.position())
  assert.equal(calls,1)
  channel=new StopChannel(s.store,80,deps);await channel.step(s.position());assert.equal(calls,1)
  now+=240000
  tape=await acceleratingTape(s.token,now,'B')
  channel=new StopChannel(s.store,80,deps)
  const balance=deps.balance
  deps.balance=async()=>{throw new Error('balance unavailable')}
  await assert.rejects(channel.step(s.position()),/balance unavailable/)
  assert.equal(s.position().state,'sizing')
  deps.balance=balance
  channel=new StopChannel(s.store,50,deps)
  await channel.step(s.position())
  assert.equal(calls,2)
  assert.equal(s.position().remaining,8)
  assert.equal(s.store.review(s.wallet,s.token)?.target,8)
  s.store.sync(s.wallet,[{token:s.token,conditionId:'condition',title:'test',size:10}])
  assert.equal(s.position().remaining,8)
  await s.engine.step(s.wallet,s.token);assert.equal(s.calls[0].shares,8)
  s.db.close()
})

test('legacy exit never posts a new sell and rediscovery keeps a completed DSH residual closed',async()=>{
  const s=setup()
  s.db.exec('DELETE FROM weather_stop_reviews')
  await s.engine.step(s.wallet,s.token)
  assert.equal(s.calls.length,0)
  assert.equal(s.position().state,'watching')
  const holding={token:s.token,conditionId:'condition',title:'test',size:2}
  s.store.sync(s.wallet,[holding,{...holding,token:'later'}])
  assert.equal(s.store.get(s.wallet,'later')?.state,'watching')
  s.db.prepare('INSERT INTO weather_stop_reviews(wallet,token,target) VALUES (?,?,?)').run(s.wallet,s.token,8)
  s.store.save({...s.position(),state:'done',remaining:0})
  s.store.sync(s.wallet,[holding])
  assert.equal(s.position().state,'done')
  s.store.sync(s.wallet,[])
  s.store.sync(s.wallet,[holding])
  assert.equal(s.position().state,'watching')
  s.db.close()
})

test('heartbeat advances during discovery and expires after the writer stops', async t => {
  const { startStopHeartbeat } = await import('../weather-stop-loss/heartbeat')
  t.mock.timers.enable({ apis:['Date','setInterval'], now:1000 })
  const db = new Database(':memory:')
  try {
    const store = new StopStore(db)
    const stop = startStopHeartbeat(() => store.heartbeat('wallet',{phase:'discovering'}))
    assert.equal(store.health('wallet').at,1000)
    for (let i=0;i<4;i++) t.mock.timers.tick(10000)
    assert.equal(store.health('wallet').at,41000)
    stop()
    store.heartbeat('wallet',{phase:'initialization_failed'})
    assert.equal(store.health('wallet').fresh,true)
    assert.equal(store.health('wallet').healthy,false)
    t.mock.timers.tick(30000)
    assert.equal(store.health('wallet').fresh,false)
  } finally { db.close() }
})

test('Chicago floor without bids pauses old reviews, survives discovery and resumes on a bid',async t=>{
  const { StopChannel } = await import('../weather-stop-loss/channel')
  const s=setup()
  t.after(()=>s.db.close())
  s.db.exec("UPDATE weather_stop_reviews SET target=NULL,due=123,metar='old',reason='hold'")
  s.store.save({...s.position(),state:'reviewing'})
  let bid:number|null=null, calls=0
  const deps={...s.deps,book:async()=>({at:Date.now(),ask:.001,bid,tick:.001,minSize:1}),
    tape:(token:string)=>new StopTape(token,async()=>marketPair(token,[]),async()=>({
      at:Date.now(),holder:{at:Date.now(),ask:.1,bid,spread:null},higher:null,askGap:null})),
    decide:async()=>{calls++;return {action:'HOLD' as const,reviewAfterSeconds:60,nextCheck:'watch',wakeOnMetar:true,reason:'wait'}}}
  let channel=new StopChannel(s.store,50,deps)
  await channel.step(s.position())
  assert.equal(s.position().state,'paused')
  assert.equal(s.store.review(s.wallet,s.token)?.due,0)
  assert.equal(s.store.review(s.wallet,s.token)?.metar,null)
  s.store.sync(s.wallet,[{token:s.token,conditionId:'condition',title:'test',size:8}])
  channel=new StopChannel(s.store,50,deps)
  channel.sync([s.position()])
  await channel.step(s.position())
  assert.equal(s.position().remaining,8)
  assert.equal(calls,0)
  assert.equal(s.db.prepare('SELECT * FROM weather_stop_events').all().length,1)
  bid=.001
  await channel.step(s.position())
  assert.equal(s.position().state,'reviewing')
  await channel.step(s.position())
  assert.equal(calls,1)
  assert.equal(s.calls.length,0)
  s.store.sync(s.wallet,[])
  assert.equal(s.position(),undefined)
})

test('KORD routine METAR above 35°F ends review once, without touching committed exits',async t=>{
  const { routineBreach } = await import('../weather-stop-loss/breach')
  const rules = "Airport (KORD) on 14 Dec '26. hourly temperature remark of any routine (METAR) observation. "+
    "SPECI is a special observation and does not count. whole degrees Fahrenheit rounded to the nearest whole degree. "+
    "https://aviationweather.gov/api/data/metar?ids=KORD&format=raw"
  const report = 'METAR KORD 142153Z 02/01 RMK T00220011'
  const check = (rawText:string, date='2026-12-14')=>routineBreach(rules,'KORD','America/Chicago',date,35,
    [{observedAtUtc:'2026-12-14T22:00:00Z',rawText}],Date.parse('2026-12-15T02:56:00Z'))
  assert.equal(check(report.replace('METAR','SPECI')),null)
  assert.equal(check(report.replace('KORD','KMDW')),null)
  assert.equal(check(report.replace('0022','0019')),null)
  assert.equal(check(report,'2026-12-15'),null)
  assert.equal(check(report.replace('142153','152153')),null)
  assert.equal(check('KORD 142153Z 02/01')?.fahrenheit,36)
  const breach=check(report)!
  assert.equal(breach.fahrenheit,36)
  const s=setup()
  t.after(()=>s.db.close())
  const selected=[{token:s.token,conditionId:'condition',title:'Chicago',size:10,breach}]
  s.store.sync(s.wallet,selected)
  assert.equal(s.position().state,'exiting')
  s.db.exec('UPDATE weather_stop_reviews SET target=NULL')
  s.store.save({...s.position(),state:'reviewing'})
  s.store.sync(s.wallet,selected)
  s.store.sync(s.wallet,selected)
  s.store.sync(s.wallet,[{...selected[0],breach:undefined}])
  assert.equal(s.position().state,'done')
  assert.equal(s.position().note,'temperature_exceeded')
  assert.equal(s.store.review(s.wallet,s.token),undefined)
  assert.equal(s.db.prepare('SELECT * FROM weather_stop_events').all().length,1)
  assert.equal(s.calls.length,0)
})

test('80% below the minimum switches to a full exit only at initial sizing',async t=>{
  const { StopChannel }=await import('../weather-stop-loss/channel')
  for (const [balance,target,percent] of [[6.25,5,80],[6.24,6.24,100],[5.109,5.10,100],[5,5,100],[4.99,4.99,100]]) {
    const s=setup({balance:async()=>balance,book:async()=>({bid:.3,tick:.01,minSize:5,at:Date.now()})})
    t.after(()=>s.db.close())
    s.db.exec('UPDATE weather_stop_reviews SET target=NULL,percent=80')
    s.store.save({...s.position(),state:'sizing'})
    const channel=new StopChannel(s.store,80,{...s.deps,decide:async()=>assert.fail()})
    await channel.step(s.position())
    const review=s.store.review(s.wallet,s.token)
    assert.equal(review?.target,target)
    assert.equal(review?.percent,percent)
    await s.engine.step(s.wallet,s.token)
    assert.deepEqual(s.calls,target<5?[]:[{shares:target,floor:.3}])
    if (target<5) assert.equal(s.position().note,'remaining_below_market_minimum')
  }
})

test('new EXIT locks 80% once, reconciles 20 + 60 and leaves the remaining 20% alone',async t=>{
  const { StopChannel }=await import('../weather-stop-loss/channel')
  const { stopConfig }=await import('../weather-stop-loss/config')
  const { exitPercent }=stopConfig({NODE_ENV:'test',POLYMARKET_FUNDER_ADDRESS:'0x'+'1'.repeat(40),WEATHER_STOP_LOSS_EXIT_PERCENT:'50'})
  assert.equal(exitPercent,80)
  let balance=100
  const fills=[20,60]
  const s=setup({balance:async()=>balance,reconcile:async()=>{
    const filled=fills.shift()!
    balance-=filled
    return {terminal:true,filled}
  }})
  t.after(()=>s.db.close())
  s.db.exec("UPDATE weather_stop_reviews SET target=NULL,alert='RAPID_DROP'")
  s.store.save({...s.position(),state:'reviewing',remaining:100})
  const now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const tape=await acceleratingTape(s.token,now)
  const channel=new StopChannel(s.store,exitPercent,{...s.deps,tape:()=>tape,
    decide:async()=>({action:'EXIT',reason:'test'})})
  await channel.step(s.position())
  assert.equal(s.store.review(s.wallet,s.token)?.target,80)
  const sync=()=>s.store.sync(s.wallet,[{token:s.token,conditionId:'condition',title:'test',size:balance}])
  for (let i=0;i<2;i++) {
    await s.engine.step(s.wallet,s.token)
    await s.engine.step(s.wallet,s.token)
    sync()
  }
  await s.engine.step(s.wallet,s.token)
  assert.deepEqual(s.calls,[{shares:80,floor:.3},{shares:60,floor:.3}])
  assert.equal(balance,20)
  assert.equal(s.position().state,'done')
  assert.deepEqual(s.db.prepare('SELECT event FROM weather_stop_events ORDER BY id').pluck().all(),
    ['dsh_exit','exit_target_locked','sell_submitted','order_reconciled','sell_submitted','order_reconciled'])
})

test('Houston 99.9 cent bid without asks stops scheduled reviews and remains paused across restart',async t=>{
  const { StopChannel } = await import('../weather-stop-loss/channel')
  const s=setup()
  t.after(()=>s.db.close())
  s.db.exec("UPDATE weather_stop_reviews SET target=NULL,due=1,metar='old',appointment='{}',reason='hold'")
  s.store.save({...s.position(),state:'reviewing'})
  let bid:number|null=.999, samples=0
  const deps={...s.deps,book:async()=>({at:Date.now(),ask:null,bid,tick:.001,minSize:1}),
    tape:(token:string)=>new StopTape(token,async()=>marketPair(token,[]),async()=>{
      samples++
      return {at:Date.now(),holder:{at:Date.now(),ask:null,bid:99.9,spread:null},higher:null,askGap:null}
    }),
    decide:async()=>assert.fail('no DSH call on ceiling book')}
  let channel=new StopChannel(s.store,50,deps)
  await channel.step(s.position())
  assert.equal(s.position().state,'paused')
  assert.equal(s.position().note,'no_seller_at_ceiling')
  assert.equal(s.store.review(s.wallet,s.token)?.appointment,null)
  assert.equal(s.store.review(s.wallet,s.token)?.due,0)
  channel=new StopChannel(s.store,50,deps)
  channel.sync([s.position()])
  channel.sample(()=>assert.fail())
  await channel.step(s.position())
  assert.equal(s.position().state,'paused')
  bid=null
  await channel.step(s.position())
  assert.equal(s.position().state,'paused')
  assert.equal(samples,1)
  assert.equal(s.db.prepare('SELECT * FROM weather_stop_events').all().length,1)
  bid=.98
  await channel.step(s.position())
  assert.equal(s.position().state,'reviewing')
  assert.equal(s.calls.length,0)
})
