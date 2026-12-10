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
import { GET } from '../app/api/weather-stop-loss/route'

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
  store.sync(wallet,[{token:'123',conditionId:'fixture',title:'测试',size:5}])
  store.save({...store.get(wallet,'123')!,state:'reviewing',note:'dsh_review_due'})
  store.db.prepare('INSERT INTO weather_stop_reviews(wallet,token,due,appointment) VALUES(?,?,?,?)')
    .run(wallet,'123',Date.now()+30000,JSON.stringify({nextCheck:'等待修复',marketWatches:[
      {type:'ASK_GAP',maxCents:10},{type:'HIGHER_LEADS',holdSeconds:60}]}))
  const response = await GET()
  assert.equal(response.status,200)
  const data = await response.json()
  assert.equal(data.thresholdCents,65)
  assert.equal(data.thresholdSide,'ask')
  client.setQueryData(['weather-stop-loss'],data)
  const html = renderToStaticMarkup(React.createElement(QueryClientProvider,{client},React.createElement(StopDashboard)))
  assert.match(html,/等待修复/)
  assert.match(html,/持仓卖一减高一档卖一 ≤ 10¢/)
  assert.match(html,/高一档卖一持续领先 60 秒/)
  assert.doesNotMatch(html,/等待 DSH 判断/)
})
