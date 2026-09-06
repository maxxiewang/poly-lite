import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/weather-agent/tasks/route'

test('task list forwards bounded pagination to Weather Agent', async t => {
  let requestUrl = ''
  t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    requestUrl = String(url)
    return Response.json([])
  })
  const response = await GET(new NextRequest('http://localhost/api/weather-agent/tasks?limit=20&offset=40'))
  const payload = await response.json() as { success: boolean; tasks: unknown[] }
  assert.equal(response.status, 200)
  assert.equal(payload.success, true)
  assert.deepEqual(payload.tasks, [])
  assert.match(requestUrl, /\/v1\/weather\/tasks\?limit=20&offset=40$/)
})

test('manual model selection reaches Python; legacy callers default to Flash', async t => {
  const bodies: Array<Record<string, unknown>> = []
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    const body = JSON.parse(String(options.body))
    bodies.push(body)
    return Response.json({ ...body, task_id: 'offline', status: 'QUEUED' })
  })
  for (const model_profile of ['flash', 'tencent_pro', undefined]) {
    const response = await POST(new NextRequest('http://localhost/api/weather-agent/tasks', {
      method: 'POST', body: JSON.stringify({ request_id: 'offline', station: 'zbaa', threshold_c: 29, model_profile }),
    }))
    assert.equal(response.status, 202)
    assert.equal(bodies.at(-1)?.model_profile, model_profile ?? 'flash')
    assert.equal(bodies.at(-1)?.station, 'ZBAA')
  }
  const response = await POST(new NextRequest('http://localhost/api/weather-agent/tasks', {
    method: 'POST', body: JSON.stringify({ request_id: 'offline', station: 'ZBAA', threshold_c: 29, model_profile: 'custom-url' }),
  }))
  assert.equal(response.status, 400)
  assert.equal(bodies.length, 3)
})
