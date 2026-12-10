import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { StopStore } from '../weather-stop-loss/store'
import { StopEngine, type StopDependencies } from '../weather-stop-loss/engine'
import { parseBook, shouldTrigger, weatherYes } from '../weather-stop-loss/logic'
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
test('fresh best ask inclusive 65; no ask, stale/future/malformed books never signal',() => {
  const raw = { asset_id:'t',timestamp:'10000',asks:[{ price:'.65',size:'5' }],bids:[{ price:'.30',size:'4' }],tick_size:'.001',min_order_size:'1' }
  assert.equal(shouldTrigger(parseBook(raw,'t',10000)),true)
  assert.equal(shouldTrigger(parseBook({ ...raw,asks:[] },'t',10000)),false)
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

test('ask confirmation, persistent HOLD appointment and one percentage target',async t=>{
  const { StopChannel } = await import('../weather-stop-loss/channel')
  const s=setup()
  s.db.exec('DELETE FROM weather_stop_reviews')
  s.store.save({...s.position(),state:'watching'})
  let now=1_000_000, ask=.98, calls=0, metar='A'
  t.mock.method(Date,'now',()=>now)
  const deps={...s.deps,book:async()=>({bid:.4,ask,tick:.01,minSize:1,at:now}),
    tape:(token:string)=>new StopTape(token, async()=>({...marketPair(token,[]), latestMetar:metar,
      higher:{label:'21°C',yesTokenId:'2'},gap:null}), async()=>({at:now,
        holder:{at:now,ask:ask*100,bid:40,spread:ask*100-40},higher:{at:now,ask:10,bid:8,spread:2},askGap:ask*100-10})),
    decide:async()=> ++calls===1 ? {action:'HOLD' as const,reviewAfterSeconds:600,nextCheck:'watch',wakeOnMetar:true,reason:'wait'}
      : {action:'EXIT' as const,reason:'new report'}}
  let channel=new StopChannel(s.store,80,deps)
  await channel.step(s.position());assert.equal(calls,0)
  ask=.65;await channel.step(s.position());now+=5000;await channel.step(s.position())
  assert.equal(calls,1)
  channel=new StopChannel(s.store,80,deps);ask=.90;await channel.step(s.position());assert.equal(calls,1)
  now+=3000;metar='B'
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
