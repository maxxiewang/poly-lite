import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { readWeatherEntryConfig } from '../weather-entry/config'
import { readDshOrderConfig } from '../weather-analysts/order-config'
import { stopConfig } from '../weather-stop-loss/config'
const { runtime, readConfig } = require('../config/runtime.cjs')
const source = readConfig()

test('YAML preserves typed values and rejects ambiguous or malformed configuration', () => {
  assert.deepEqual(readConfig('flag: false # disabled\nlegacy: null\nlimit: 95'), { flag: false, legacy: null, limit: 95 })
  for (const invalid of ['flag: false\nflag: true', 'nas: [', 'a: 1\n---\nb: 2']) {
    assert.throws(() => readConfig(invalid), /runtime.yaml/)
  }
})

test('PM2 definitions cover the selected jobs once, with valid scripts and shared settings', () => {
  const nas = runtime('nas')
  const apps = require('../ecosystem.nas.config.js').apps
  assert.deepEqual(apps.map((a: {name:string}) => a.name), nas.names.length ? nas.names : ['maintenance'])
  for (const app of apps) {
    if (app.name === 'maintenance') continue
    assert.equal(app.instances, 1)
    assert.ok(existsSync(app.args.find((arg: string) => arg.endsWith('.ts'))))
    assert.equal(app.args.some((s: string) => s.includes('trading.env')), ['weather-entry','weather-dsh','weather-stop-loss'].includes(app.name))
    assert.deepEqual(readWeatherEntryConfig(app.env).invalid, [])
    assert.equal(readDshOrderConfig(app.env).analysisEnabled, source.nas.dshAnalysisEnabled && source.nas.workers['weather-dsh'])
  }
  const cloud = runtime('cloud')
  const list = require('../ecosystem.config.js').apps.map((a: {name:string}) => a.name)
  for (const name of Object.keys(cloud.workers)) assert.equal(list.includes(name), cloud.names.includes(name))
})

test('null keeps legacy values, explicit false wins even over a live environment', () => {
  const input = structuredClone(source)
  input.nas.dshOrdersEnabled = input.nas.workers['weather-stop-loss'] = false
  input.cloud.workers['weather-dsh'] = true
  input.cloud.entryOrdersEnabled = false
  input.cloud.dshAnalysisEnabled = input.cloud.dshOrdersEnabled = null
  input.cloud.strategy = {}
  const old = { WEATHER_DSH_ORDERS_ENABLED: 'true', WEATHER_ENTRY_ORDERS_ENABLED: 'true', WEATHER_ENTRY_MAX_PRICE_CENTS: '94' }
  const inherited = { ...old, ...runtime('cloud', input).env }
  assert.equal(readDshOrderConfig(inherited).enabled, false)
  assert.equal(readWeatherEntryConfig(inherited).ordersEnabled, false)
  assert.equal(readWeatherEntryConfig(inherited).maxPrice, .94)
  input.cloud.entryOrdersEnabled = true
  assert.equal(readWeatherEntryConfig(runtime('cloud', input).env).ordersEnabled, true)
  assert.equal(readWeatherEntryConfig(runtime('nas', input).env).ordersEnabled, false)
  input.cloud.dshAnalysisEnabled = false
  input.cloud.strategy.WEATHER_ENTRY_MAX_PRICE_CENTS = 96
  assert.throws(() => runtime('cloud', input))
  input.cloud.strategy.WEATHER_ENTRY_MAX_PRICE_CENTS = 95
  const updated = { ...old, ...runtime('cloud', input).env }
  assert.equal(readDshOrderConfig(updated).enabled, false)
  assert.equal(readWeatherEntryConfig(updated).maxPrice, .95)
})

test('invalid values, unknown fields, and overlapping execution hosts are rejected', () => {
  const input = structuredClone(source)
  assert.throws(() => runtime('other', input))
  input.nas.dshOrdersEnabled = true
  input.cloud.dshOrdersEnabled = null
  assert.throws(() => runtime('nas', input), /cloud.dshOrdersEnabled/)
  input.cloud.dshOrdersEnabled = false
  assert.throws(() => runtime('nas', input), /retired/)
  input.nas.dshOrdersEnabled = false
  input.nas.entryOrdersEnabled = input.cloud.entryOrdersEnabled = true
  assert.throws(() => runtime('nas', input), /mechanical/)
  input.cloud.entryOrdersEnabled = false
  assert.equal(runtime('nas', input).env.WEATHER_ENTRY_ORDERS_ENABLED, 'true')
  input.nas.workers['weather-stop-loss'] = true
  input.cloud.workers['weather-stop-loss'] = true
  assert.throws(() => runtime('cloud', input), /cloud weather-stop-loss/)
  input.cloud.workers['weather-stop-loss'] = false
  const wallet = '0x' + '1'.repeat(40)
  assert.equal(stopConfig({ ...runtime('nas', input).env, POLYMARKET_FUNDER_ADDRESS: wallet }).enabled, true)
  assert.equal(runtime('cloud', input).names.includes('weather-stop-loss'), false)
  for (const change of [{ dshOrdersEnabled: 'false' }, { unknown: true }, { strategy: { ...input.nas.strategy, WEATHER_DSH_MAX_PRICE_CENTS: 100 } }])
    assert.throws(() => runtime('nas', { ...input, nas: { ...input.nas, ...change } }))
})
