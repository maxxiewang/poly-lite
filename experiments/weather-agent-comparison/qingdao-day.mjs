// Replay the frozen public archive, never consulting the live market.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { Session } from '@deepseek-ai/dsh-session'
import { Mastra } from '@mastra/core/mastra'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'

const directory = new URL('../../output/weather/qingdao_lifecycle_20261201/', import.meta.url)
const data = JSON.parse(fs.readFileSync(new URL('sources.json', directory)))
const epoch = s => Date.parse(s) / 1000
const midnight = epoch('2026-12-01T00:00:00+08:00')
const local = t => new Date((t + 28800) * 1000).toISOString().slice(5, 16)
const reports = data.metar.filter(r => r.obsTime >= midnight && r.obsTime <= data.cutoff)
const times = new Set([data.cutoff])
for (let t = Math.ceil(epoch(data.created) / 300) * 300; t < data.cutoff; t += 300) times.add(t)
for (const r of reports) if (epoch(r.receiptTime) <= data.cutoff) times.add(epoch(r.receiptTime))
const histories = data.markets.map(m => m.history.toSorted((a,b) => a.t-b.t))
const offsets = histories.map(() => -1)
function snapshot(t) {
  const panel = histories.map((rows,i) => {
    while (rows[offsets[i]+1]?.t <= t) offsets[i]++
    const row = rows[offsets[i]]
    return row && t-row.t <= 300 ? { label:data.markets[i].label, p:row.p } : null
  })
  const visible = reports.filter(r => epoch(r.receiptTime) <= t).sort((a,b) => a.obsTime-b.obsTime)
  const latest = visible.at(-1)
  const taf = data.taf.find(r => epoch(r.dbPopTime) <= t && r.validTimeFrom <= t && t < r.validTimeTo)
  return { at:local(t), epoch:t, fresh:panel.filter(Boolean).length,
    leaders:panel.every(Boolean) ? panel.toSorted((a,b) => b.p-a.p).slice(0,2) : [],
    latest:latest?.temp ?? null, observedHigh:visible.length ? Math.max(...visible.map(r => r.temp)) : null,
    taf:taf?.rawTAF ?? null }
}
const frames = [...times].sort((a,b) => a-b).map(snapshot)
const initial = { leader:null, since:null, switches:0, complete:0 }
function advance(previous, frame) {
  const first = frame.leaders[0]
  const leader = first && first.p > frame.leaders[1].p ? first.label : null
  return { leader, since:leader ? (leader === previous.leader ? previous.since : frame.at) : null,
    switches:previous.switches + Number(Boolean(leader && previous.leader && previous.leader !== leader)),
    complete:previous.complete + Number(frame.leaders.length > 0), latestFrame:frame }
}
const state = z.custom()
const input = z.object({ previous:state, frame:z.custom() })
const workflow = createWorkflow({ id:'city-day',inputSchema:input,outputSchema:state }).then(createStep({
  id:'update',inputSchema:input,outputSchema:state,execute:async({inputData}) => advance(inputData.previous,inputData.frame),
})).commit()
const mastra = new Mastra({workflows:{day:workflow},logger:false})
const session = Session.create(data.slug)
let prior = initial
for (const frame of frames) {
  const run = await mastra.getWorkflow('day').createRun()
  const result = await run.start({inputData:{previous:prior,frame}})
  assert.equal(result.status,'success')
  prior = result.result
  session.append('user/message',{role:'user',content:[{type:'text',text:JSON.stringify(frame)}],source:{kind:'user'}},{surfaceOp:'append'})
}
// Rebuild from the model-visible timeline and compare the completed projections.
const history = session.deriveMessages()
const rebuilt = history.reduce((s,m) => advance(s,JSON.parse(m.content[0].text)),initial)
assert.deepEqual(prior,rebuilt)
const result = { event:data.eventId, cutoff:local(data.cutoff), frames:frames.length, final:prior,
  sampledTemperatures:reports.map(r => [local(r.obsTime),r.temp]).sort(),
  hourly:frames.filter(f => f.epoch >= midnight && f.epoch%3600 === 0),
  mastraStateBytes:Buffer.byteLength(JSON.stringify(prior)),dshMessageBytes:Buffer.byteLength(JSON.stringify(history)) }
fs.writeFileSync(new URL('comparison.json',directory),JSON.stringify(result,null,2)+'\n')
console.log(result.frames,result.final,result.sampledTemperatures,result.hourly.map(f => [f.at,f.leaders]),result.mastraStateBytes,result.dshMessageBytes)
