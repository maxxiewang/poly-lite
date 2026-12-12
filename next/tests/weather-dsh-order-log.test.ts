import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { OrderJournal } from '../weather-entry/journal'
import { legStatus, readLedger } from '../app/logs/ledger'

test('read-only log preserves independent leg outcomes and the original attempt after later reviews', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-log-'))
  const file = path.join(dir, 'entry-orders.sqlite')
  const key = '29:2026-12-07'
  try {
    assert.equal(readLedger(file,[key]), null)
    assert.equal(existsSync(file), false)
    const db = new Database(file)
    try {
      const j = new OrderJournal(db)
      j.claim(key,'first','token',5,{price:.95,shares:5,expiresAt:1800000000})
      j.recordEvent('2026-12-07T06:08:15Z','first','dsh_order_attempt',{cityDay:key,bestAsk:.98,maxPrice:.97})
      j.update(key,'unknown',null,{httpStatus:400,stage:'post'})
      j.updateGtd(key,'closed','gtd',{platformStatus:'CANCELED',filledShares:0})
      for (let i=0;i<21;i++) j.recordEvent('2026-12-07T07:00:00Z','dsh-reconcile','reconcile_manual_review',{cityDay:key})
    } finally { db.close() }
    const row = readLedger(file,[key])!.get(key)!
    assert.equal(row.fak?.signal_id,'first')
    assert.equal(legStatus(row.fak!), '结果未知，待核对')
    assert.equal(legStatus(row.gtd!), '已结束 · 零成交')
    assert.equal(row.events.length,22)
    assert.equal(row.events[0].run_id,'first')
    assert.equal(row.attempt?.event,'dsh_order_attempt')
  } finally { rmSync(dir,{recursive:true,force:true}) }
})
