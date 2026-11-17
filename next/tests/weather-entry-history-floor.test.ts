import test from 'node:test'
import assert from 'node:assert/strict'
import {historicalWindow} from '../weather-entry/price-history'
const at=Date.parse('2026-11-17T07:46:09Z')
const base=Array.from({length:70},(_,i)=>({t:at/1000-4200+i*60,p:.8}))
test('Chongqing 63.1 between minute checkpoints fails despite 60/60 coverage',()=>{
 const low={t:Date.parse('2026-11-17T07:21:14Z')/1000,p:.631}
 const points=[...base,low].sort((a,b)=>a.t-b.t)
 for(const seconds of [0,5,14,30,59]){
  const result=historicalWindow(points,at+seconds*1000,at,.65)
  assert.equal(result.samples,60);assert.equal(result.minimum,.631)
  assert.ok(result.floorEvidence?.below.some(s=>s.sourceAt===low.t*1000))
 }
})
test('final-minute raw low cannot escape coverage sampling; present and future prices excluded',()=>{
 const points=[...base,{t:at/1000-5,p:.64},{t:at/1000,p:.01}]
 assert.equal(historicalWindow(points,at,at,.65).minimum,.64)
 assert.equal(historicalWindow([...base,{t:at/1000,p:.01}],at,at,.65).minimum,.8)
})
test('raw scan cannot turn missing coverage into 60/60 and 65 is inclusive',()=>{
 const incomplete=historicalWindow([{t:at/1000-10,p:.65}],at,at,.65)
 assert.equal(incomplete.samples,0)
 const full=historicalWindow(base.map(p=>({...p,p:.65})),at,at,.65)
 assert.equal(full.samples,60);assert.equal(full.minimum,.65);assert.deepEqual(full.floorEvidence?.below,[])
})
test('low blocks at left boundary and releases after leaving with a fresh replacement',()=>{
 const start=at/1000-3600
 const points=[...base.filter(p=>p.t!==start),{t:start,p:.64},{t:start+1,p:.8}].sort((a,b)=>a.t-b.t)
 assert.equal(historicalWindow(points,at,at,.65).minimum,.64)
 assert.equal(historicalWindow(points,at+1000,at,.65).minimum,.8)
})
