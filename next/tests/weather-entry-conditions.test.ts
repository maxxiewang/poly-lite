import test from 'node:test'
import assert from 'node:assert/strict'
import {entryConditions} from '../weather-entry/condition-status'
import type {BucketProgress} from '../weather-entry/status-types'
const now=Date.parse('2026-11-15T05:28:00Z')
const candidate:BucketProgress={label:'15°C',ask:.95,samples:60,minimum:.66,historyFetchedAt:now,
 lastQuoteAt:now,gapCount:0,reason:'above_threshold',bookCheck:{ask:.95,bid:.8,fetchedAt:now}}
test('shows all five checks and all concurrent failures, not only the first',()=>{
 assert.deepEqual(entryConditions(candidate,.9,.98,30,now).map(c=>c.state),Array(5).fill('pass'))
 const c={...candidate,ask:.98,minimum:.64,bookCheck:{ask:.98,bid:.60,fetchedAt:now}}
 assert.deepEqual(entryConditions(c,.9,.98,30,now).map(c=>c.state),['pass','fail','fail','fail','fail'])
})
test('missing and stale book data never looks passed; disconnected snapshot is unknown',()=>{
 assert.deepEqual(entryConditions({...candidate,bookCheck:undefined},.9,.98,30,now).slice(3).map(c=>c.state),['unknown','unknown'])
 assert.deepEqual(entryConditions(candidate,.9,.98,30,now+30001).slice(3).map(c=>c.state),['unknown','unknown'])
 assert.deepEqual(entryConditions(candidate,.9,.98,30,now,false).map(c=>c.state),Array(5).fill('unknown'))
 assert.equal(entryConditions({...candidate,samples:58},.9,.98,30,now)[1].state,'unknown')
 assert.equal(entryConditions(candidate,.9,.98,30,now+120001)[1].state,'unknown')
})
test('boundaries match trading: 65 included, 98 excluded, bid60 excluded, spread30 included',()=>{
 const rows=entryConditions({...candidate,minimum:.65,bookCheck:{ask:.95,bid:.65,fetchedAt:now}},.9,.98,30,now)
 assert.equal(rows[1].state,'pass');assert.equal(rows[4].state,'pass')
 assert.equal(entryConditions({...candidate,bookCheck:{ask:.95,bid:null,fetchedAt:now}},.9,.98,30,now)[3].detail,'当前没有有效买盘')
})
