import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'

test('manual DSH stop applies only to the selected city and local day, even before first analysis', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'weather-dsh-stop-'))
  const previous = process.env.WEATHER_DSH_DIR
  process.env.WEATHER_DSH_DIR = dir
  t.after(async () => {
    if (previous === undefined) delete process.env.WEATHER_DSH_DIR
    else process.env.WEATHER_DSH_DIR = previous
    await rm(dir, { recursive: true, force: true })
  })
  const { GET, POST } = await import('../app/api/weather-analysts/[cityId]/route')
  const { dshStopped, root } = await import('../weather-analysts/files')
  assert.equal(root, dir)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
  const context = { params: { cityId: '6' } }
  const url = 'http://localhost/api/weather-analysts/6?date='
  const stop = (date: string, site = 'same-origin') => POST(new NextRequest(url + date, {
    method: 'POST', headers: { 'sec-fetch-site': site, 'x-dsh-action': 'stop' },
  }), context)
  assert.equal((await stop(today, 'cross-site')).status, 403)
  assert.equal((await stop('2000-01-01')).status, 409)
  assert.equal(dshStopped(6, today), false)
  assert.equal((await stop(today)).status, 200)
  assert.equal((await stop(today)).status, 200)
  const data = await (await GET(new NextRequest(url + today), context)).json()
  assert.equal(data.stopped, true)
  assert.equal(data.record, null)
  assert.equal(dshStopped(6, today), true)
  assert.equal(dshStopped(49, today), false)
  assert.equal(dshStopped(6, '2099-01-01'), false)
})
