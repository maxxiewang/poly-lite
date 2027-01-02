import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import StopDashboard from '../app/weather-stop-loss/StopDashboard'
import { closeDatabase } from '../database/db'
import { stopStore } from '../weather-stop-loss/store'
import { GET, POST } from '../app/api/weather-stop-loss/route'
import { GET as getMarket } from '../app/api/weather-stop-loss/market/route'
import { describeEvent, marketName } from '../app/weather-stop-loss/stop-view'

test('isolated ledger exposes review conditions to the shared desktop and mobile dashboard', async t => {
  const dir = mkdtempSync(path.join(tmpdir(),'stop-dashboard-'))
  const wallet = '0x' + '1'.repeat(40)
  const env = { DB_PATH:path.join(dir,'test.db'), POLYMARKET_FUNDER_ADDRESS:wallet,
    WEATHER_STOP_LOSS_ENABLED:'true', WEATHER_STOP_LOSS_EXIT_PERCENT:'50' }
  const previous = Object.entries(env).map(([k]) => [k, process.env[k]] as const)
  const react = Object.getOwnPropertyDescriptor(globalThis,'React')
  const client = new QueryClient()
  t.after(() => {
    client.clear()
    closeDatabase()
    for (const [key,value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    if (react) Object.defineProperty(globalThis,'React',react)
    else Reflect.deleteProperty(globalThis,'React')
    rmSync(dir,{recursive:true,force:true})
  })
  Object.assign(process.env,env)
  Object.assign(globalThis,{React})
  writeFileSync(env.DB_PATH,'')
  const store = stopStore()
  const current = {token:'123',conditionId:'fixture',title:'测试',size:5}
  const removed = '7'.repeat(76)
  const title = 'Will the highest temperature in Chengdu be 31°C on September 3?'
  store.sync(wallet,[current,{token:removed,conditionId:'gone',title,size:3}])
  store.event(wallet,removed,'dsh_hold',{reason:'等待持仓修复',book:{ask:.625,bid:.59}})
  store.sync(wallet,[current])
  store.save({...store.get(wallet,'123')!,state:'reviewing',note:'dsh_review_due'})
  store.db.prepare('INSERT INTO weather_stop_reviews(wallet,token,due,appointment) VALUES(?,?,?,?)')
    .run(wallet,'123',Date.now()+30000,JSON.stringify({nextCheck:'等待修复',challenger:'58-59°F',
      baseline:{at:Date.now(),holder:{ask:15.6},higher:{ask:83},askGap:-67.4},marketWatches:[
        {type:'ASK_GAP',maxCents:10},{type:'HIGHER_LEADS',holdSeconds:60},{type:'HIGHER_ASK_ABOVE',cents:85}]}))
  const response = await GET()
  assert.equal(response.status,200)
  const data = await response.json()
  assert.deepEqual(data.alertRules,{leadCents:30,leadMinutes:30,dropCents:20,dropMinutes:5})
  assert.equal(data.exitPercent,80)
  client.setQueryData(['weather-stop-loss'],data)
  const html = renderToStaticMarkup(React.createElement(QueryClientProvider,{client},React.createElement(StopDashboard)))
  assert.match(html,/等待修复/)
  assert.match(html,/竞争档 58–59°F/)
  assert.match(html,/连续超过 30 分钟/)
  assert.match(html,/5 分钟内跌 ≥ 20¢/)
  assert.match(html,/持仓卖一减竞争档卖一 ≤ 10¢/)
  assert.match(html,/竞争档卖一持续领先 60 秒/)
  assert.match(html,/竞争档卖一 ≥ 85¢/)
  assert.doesNotMatch(html,/高一档/)
  assert.doesNotMatch(html,/等待 DSH 判断/)
  assert.match(html,/等待持仓修复/)
  assert.match(html,/持仓卖一 62.5¢/)
  assert.equal(html.match(/成都 · 9月3日 · 31°C/g)?.length,3) // selector + both timeline entries
  assert.doesNotMatch(html,new RegExp('>'+removed+'<'))
  assert.match(html,/移出监测/)
  assert.equal(data.events[0].id > data.events[1].id,true)

  assert.match(html,/人工结束复核/)
  const end = (site:string)=>POST(new Request('http://localhost/api/weather-stop-loss',{
    method:'POST',headers:{'sec-fetch-site':site,'x-stop-action':'end-review'},
    body:JSON.stringify({token:'123',updatedAt:data.positions[0].updatedAt}),
  }))
  assert.equal((await end('cross-site')).status,403)
  assert.equal((await end('same-origin')).status,200)
  assert.equal((await end('same-origin')).status,409)
  store.sync(wallet,[current])
  client.setQueryData(['weather-stop-loss'],await (await GET()).json())
  const ended = renderToStaticMarkup(React.createElement(QueryClientProvider,{client},React.createElement(StopDashboard)))
  assert.match(ended,/已人工结束复核/)
  assert.doesNotMatch(ended,/下次复核|人工结束复核<\/button>/)

  // Only a token in this wallet's recent log can initiate a historical lookup.
  const condition = '0x'+'a'.repeat(64)
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    calls.push(url)
    if (url.includes('markets-by-token')) return Response.json({condition_id:condition})
    if (new URL(url).searchParams.get('closed') !== 'any') return Response.json([])
    return Response.json([{conditionId:condition,version:'v2',closed:true,question:title,
      slug:'highest-temperature-in-chengdu-on-september-3-2026-31c',positionIds:['555','556'],outcomes:['Yes','No']}])
  })
  const lookup = (token:string)=>getMarket(new Request('http://localhost/api/weather-stop-loss/market?token='+token))
  store.event('another wallet','888','position_left_monitor')
  assert.equal((await lookup('888')).status,404)
  assert.equal((await lookup('invalid')).status,400)
  assert.equal(calls.length,0)
  store.event(wallet,'555','position_left_monitor')
  store.event(wallet,'556','position_left_monitor')
  const historical = await (await lookup('555')).json()
  assert.equal(historical.title,title)
  assert.equal((await (await lookup('555')).json()).title,title)
  assert.equal(calls.length,2)
  assert.equal((await (await lookup('556')).json()).title,null)
  assert.ok(calls.every(url=>!url.includes(wallet)))

  // No current positions or stored names, and the log day differs from the market day.
  const old = {token:'555',at:Date.parse('2026-09-06T12:00:00Z'),details:'{}'}
  client.setQueryData(['weather-stop-loss'],{...data,positions:[],events:[
    {...old,id:2,event:'position_left_monitor'},{...old,id:1,event:'dsh_hold'},
  ]})
  client.setQueryData(['stop-market','555'],historical)
  const history = renderToStaticMarkup(React.createElement(QueryClientProvider,{client},React.createElement(StopDashboard)))
  assert.equal(history.match(/成都 · 2026年9月3日 · 31°C/g)?.length,3)
  assert.match(history,/记录日期 · 2026年9月/)
  assert.doesNotMatch(history,/历史市场|城市和日期暂缺/)
})

test('market labels put the local market day first and hide unresolved identifiers',()=>{
  const token='2'.repeat(72)
  assert.equal(marketName('未命名市场',token,'12°C'),'城市和日期暂缺 · 12°C')
  assert.equal(marketName(token,token),'城市和日期暂缺')
  assert.equal(marketName('0x'+'a'.repeat(64),token),'城市和日期暂缺')
  assert.equal(marketName('Will the highest temperature in Miami be between 62 and 63°F on December 11?',token),'迈阿密 · 12月11日 · 62–63°F')
  assert.equal(marketName('Will the highest temperature in London be -1°C or below on January 2, 2027?',token),'伦敦 · 2027年1月2日 · -1°C及以下')
  const chicago = 'Will the highest temperature in Chicago be between 46-47°F on December 9?'
  assert.equal(marketName(chicago,token,undefined,'highest-temperature-in-chicago-on-december-9-2026-46-47f'),'芝加哥 · 2026年12月9日 · 46–47°F')
  assert.equal(marketName(chicago,token,undefined,'highest-temperature-in-chicago-on-december-10-2026-46-47f'),'芝加哥 · 12月9日 · 46–47°F')
  assert.equal(marketName('unexpected market name',token),'unexpected market name')
})

const entry={id:101,at:Date.now(),token:'123'}
function event(name:string,details:unknown) {
  return describeEvent({...entry,event:name,details:JSON.stringify(details)})
}
test('event summaries distinguish held, submitted, partial and completed targets',()=>{
  const current={holder:{ask:63,bid:60},higher:{ask:32,bid:30}}
  const hold=event('dsh_hold',{current,reason:'等待修复',nextCheck:'竞争档是否持续领先',wake:'timer',
    marketWatches:[{type:'HOLDER_ASK_ABOVE',cents:70}],wakeOnMetar:true})
  assert.equal(hold.summary,'等待修复')
  assert.deepEqual(hold.facts,['持仓卖一 63¢','竞争档卖一 32¢'])
  assert.ok(hold.rows.some(([k,v])=>k==='提前复核' && v==='持仓卖一 ≥ 70¢ 或 收到新机场报文'))
  const invalid=event('dsh_exit_invalidated',{current,invalid:'ask_recovered',reason:'此前下跌',after:{holder:{ask:85},higher:{ask:11}}})
  assert.match(invalid.summary,/回升/)
  assert.ok(invalid.rows.some(([k,v])=>k==='返回时卖一' && v.includes('85¢')))
  assert.match(event('sell_submitted',{shares:20,minPrice:.356}).summary,/20 份，最低价 35.6¢，等待成交确认/)
  assert.match(event('order_reconciled',{filled:12.3,remaining:7.7}).summary,/12.3 份，仍需卖出 7.7 份/)
  assert.match(event('order_reconciled',{filled:7.7,remaining:0}).summary,/本轮卖出目标已完成/)
  assert.equal(event('submission_unknown',{}).category,'异常')
  assert.match(event('submission_unknown',{}).summary,/人工核对/)
})

test('a lower competing bucket and a replacement during review retain their own labels',()=>{
  const current={holder:{ask:15.6,bid:15.2},higher:{ask:83,bid:81}}
  const hold=event('dsh_hold',{current,holding:'60-61°F',challenger:'58-59°F',wake:'HIGHER_LEADS',
    crossed:'CHALLENGER_CHANGED',afterChallenger:'64-65°F'})
  assert.deepEqual(hold.facts,['持仓卖一 15.6¢','竞争档 58–59°F 卖一 83¢'])
  const rows=Object.fromEntries(hold.rows)
  assert.equal(rows['唤醒原因'],'竞争档持续领先')
  assert.equal(rows['重新复核'],'竞争档已更换')
  assert.equal(rows['60–61°F'],'卖一 15.6¢　买一 15.2¢')
  assert.equal(rows['58–59°F'],'卖一 83¢　买一 81¢')
  assert.equal(rows['返回时竞争档'],'64–65°F')
  assert.equal(Object.fromEntries(event('dsh_exit',{wake:'CHALLENGER_CHANGED'}).rows)['唤醒原因'],'竞争档已更换')
})

test('legacy and malformed entries do not fabricate a price or a fill',()=>{
  assert.deepEqual(event('dsh_hold',{book:{ask:.62,bid:.4}}).facts,['持仓卖一 62¢'])
  assert.deepEqual(event('dsh_hold',{current:{},due:1e30}).facts,[])
  assert.doesNotMatch(event('order_reconciled',{}).summary,/已完成|0 份/)
  assert.equal(describeEvent({...entry,event:'dsh_hold',details:'{'}).label,'继续持有')
  assert.equal(event('unrecognized_action',{}).label,'监测记录')
})

test('one-sided pauses distinguish Houston from legacy floor events',()=>{
  assert.match(event('dsh_paused',{note:'no_seller_at_ceiling'}).summary,/99\.9¢/)
  assert.match(event('dsh_paused',{askCents:0.1}).summary,/0\.1¢/)
})
