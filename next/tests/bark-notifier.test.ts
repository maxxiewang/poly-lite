import assert from 'node:assert/strict'
import test from 'node:test'

import { sendBarkNotification } from '@/services/notifications/bark-notifier'

test('Bark requires a successful business response code', async (context) => {
  const originalFetch = globalThis.fetch
  const originalKey = process.env.BARK_KEY
  const originalServer = process.env.BARK_SERVER
  context.after(() => {
    globalThis.fetch = originalFetch
    if (originalKey == null) delete process.env.BARK_KEY
    else process.env.BARK_KEY = originalKey
    if (originalServer == null) delete process.env.BARK_SERVER
    else process.env.BARK_SERVER = originalServer
  })

  process.env.BARK_KEY = 'test-key'
  process.env.BARK_SERVER = 'https://example.test'
  let attempts = 0
  globalThis.fetch = async () => {
    attempts += 1
    return new Response(JSON.stringify({ code: 400, message: 'rejected' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const result = await sendBarkNotification({ title: 'test', body: 'test' })
  assert.deepEqual(result, { sent: false, reason: 'request_failed' })
  assert.equal(attempts, 3)
})
