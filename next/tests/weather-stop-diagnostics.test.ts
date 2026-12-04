import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { stopErrorDetails } from '../weather-stop-loss/diagnostics'
import { discoverStopPositions, DiscoveryFailure, type DiscoveryDependencies } from '../weather-stop-loss/discovery'
import { normalizeCurrentPosition } from '../services/polymarket/current-positions-client'
import { StopStore } from '../weather-stop-loss/store'
const position=normalizeCurrentPosition({asset:'123',conditionId:'c',size:10,slug:'market',eventSlug:'highest-temperature-in-milan-on-november-13-2026',outcome:'Yes'})!
const deps:DiscoveryDependencies={positions:async()=>[position],managed:()=>false,market:async()=>[{conditionId:'c',slug:'market',version:'v2',positionIds:'["123","456"]',outcomes:'["Yes","No"]',closed:false,active:true,acceptingOrders:true}]}
test('diagnostics retain network/HTTP causes but never raw message or credential content',()=>{
  const secret='private-key=secret authorization=secret https://host?key=secret'
  const details=stopErrorDetails(Object.assign(new Error(secret),{status:403,cause:{code:'ECONNRESET'}}))
  assert.equal(details.httpStatus,403);assert.equal(details.errorCode,'ECONNRESET');assert.ok(!JSON.stringify(details).includes('secret'))
  assert.equal(stopErrorDetails(Object.assign(new Error('timeout'),{name:'TimeoutError'})).reason,'request_timeout')
  assert.equal(stopErrorDetails(Object.assign(new Error('sensitive SQL'),{code:'SQLITE_BUSY'})).reason,'storage_error')
})
test('initialization errors identify positions API versus Gamma versus identity validation',async()=>{
  const cases:[Partial<DiscoveryDependencies>,string][]=[
    [{positions:async()=>{throw Object.assign(new Error('HTTP failure'),{status:400})}},'positions_api'],
    [{market:async()=>{throw Object.assign(new Error('timeout'),{name:'TimeoutError'})}},'gamma_market_lookup'],
    [{market:async()=>[]},'market_identity_validation'],
    [{managed:()=>{throw Object.assign(new Error('database'),{code:'SQLITE_BUSY'})}},'manual_control_lookup'],
  ]
  for(const [override,stage] of cases) await assert.rejects(discoverStopPositions('wallet',{...deps,...override}),error=>error instanceof DiscoveryFailure&&error.context.stage===stage)
})
test('diagnostic discovery preserves enrollment identity checks and manual-control exclusion',async()=>{
  assert.deepEqual(await discoverStopPositions('wallet',deps),[{token:'123',conditionId:'c',title:'未命名市场',size:10}])
  assert.deepEqual(await discoverStopPositions('wallet',{...deps,managed:()=>true}),[])
  await assert.rejects(discoverStopPositions('wallet',{...deps,market:async()=>[{conditionId:'wrong',slug:'market'}]}),e=>e instanceof DiscoveryFailure&&e.details.reason==='market_identity_mismatch')
})
test('initialization failures report unhealthy even while a process is alive',()=>{
  const db=new Database(':memory:');const store=new StopStore(db)
  store.heartbeat('w',{phase:'initialization_failed',stage:'positions_api'});assert.equal(store.health('w').healthy,false)
  store.heartbeat('w',{phase:'monitoring'});assert.equal(store.health('w').healthy,true);db.close()
})
