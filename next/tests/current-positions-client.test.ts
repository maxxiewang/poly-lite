import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchCurrentPolymarketPositions, normalizeCurrentPosition } from '@/services/polymarket/current-positions-client'
const wallet='0x1111111111111111111111111111111111111111'
const row=(token='123',extra:Record<string,unknown>={})=>({token_id:token,condition_id:'condition',current_size:12.5,total_size:1000,avg_price:.42,entry_cost_usdc:5.25,current_value:6.5,unrealized_pnl:1.25,percent_pnl:23.81,current_price:.52,title:'Weather market',slug:'weather-line',event_slug:'weather-event',outcome:'Yes',end_date:'2026-11-14',status:'OPEN',redeemable:false,...extra})
const envelope=(data:unknown[],next:string|null=null)=>({data,pagination:{limit:500,offset:0,has_more:next!==null,next_cursor:next}})
const response=(data:unknown)=>new Response(JSON.stringify(data),{status:200})
test('v2 normalization uses held shares, maps metadata and dashboard economics without lifetime-size substitution',()=>{
  assert.deepEqual(normalizeCurrentPosition(row()),{asset:'123',conditionId:'condition',size:12.5,avgPrice:.42,initialValue:5.25,currentValue:6.5,cashPnl:1.25,percentPnl:23.81,curPrice:.52,title:'Weather market',slug:'weather-line',eventSlug:'weather-event',outcome:'Yes',endDate:'2026-11-14'})
  assert.equal(normalizeCurrentPosition(row('dust',{current_size:.01})),null)
  assert.equal(normalizeCurrentPosition({asset:'legacy',conditionId:'c',size:2})?.asset,'legacy')
})
test('v2 OPEN query follows cursors with same wallet, excludes redeemable rows and never sends v1 params',async()=>{
  const urls:URL[]=[]
  const positions=await fetchCurrentPolymarketPositions(wallet,{fetchImpl:async input=>{
    const u=new URL(String(input));urls.push(u)
    return response(u.searchParams.has('cursor')?envelope([row('big',{current_value:20}),row('closed',{status:'CLOSED'})]):envelope([row('small'),row('redeemable',{status:'REDEEMABLE',redeemable:true})],'opaque+/='))
  }})
  assert.deepEqual(positions.map(p=>p.asset),['big','small'])
  assert.equal(urls.length,2)
  for(const u of urls){
    assert.equal(u.pathname,'/v2/positions');assert.equal(u.searchParams.get('user'),wallet)
    assert.equal(u.searchParams.get('status'),'OPEN');assert.equal(u.searchParams.get('filter_amount'),'0.01')
    assert.equal(u.searchParams.get('sort_by'),'CURRENT_VALUE');assert.equal(u.searchParams.get('include_archived'),'true')
    for(const key of ['offset','redeemable','sizeThreshold','sortBy'])assert.equal(u.searchParams.has(key),false)
  }
  assert.equal(urls[1].searchParams.get('cursor'),'opaque+/=')
})
test('500 rows with a terminal cursor are complete, not erroneously truncated',async()=>{
  const result=await fetchCurrentPolymarketPositions(wallet,{fetchImpl:async()=>response(envelope(Array.from({length:500},(_,i)=>row(String(i)))))})
  assert.equal(result.length,500)
})
test('broken envelopes, invalid rows and repeated cursors fail rather than enroll an empty/partial portfolio',async()=>{
  for(const data of [[],{data:[]},envelope([{}]),{data:[],pagination:{has_more:true,next_cursor:null}}, {data:[],pagination:{has_more:false,next_cursor:'unexpected'}}]) {
    await assert.rejects(fetchCurrentPolymarketPositions(wallet,{fetchImpl:async()=>response(data)}),/positions_invalid/)
  }
  await assert.rejects(fetchCurrentPolymarketPositions(wallet,{fetchImpl:async()=>response(envelope([row()],'repeat'))}),/positions_invalid_pagination/)
})
test('later-page errors retain HTTP status; no partial list is returned',async()=>{
  let count=0
  await assert.rejects(fetchCurrentPolymarketPositions(wallet,{fetchImpl:async()=>++count===1?response(envelope([row()],'next')):new Response('',{status:503})}),e=>(e as {status:number}).status===503)
  assert.equal(count,2)
})
test('conflicting duplicate position sizes abort the snapshot',async()=>{
  let count=0
  await assert.rejects(fetchCurrentPolymarketPositions(wallet,{fetchImpl:async()=>response(++count===1?envelope([row()],'next'):envelope([row('123',{current_size:20})]))}),/positions_changed/)
})
test('valid empty v2 response represents no open positions',async()=>{
  assert.deepEqual(await fetchCurrentPolymarketPositions(wallet,{fetchImpl:async()=>response(envelope([]))}),[])
})
