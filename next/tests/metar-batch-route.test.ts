import assert from 'node:assert/strict'
import test from 'node:test'

import { GET } from '@/app/api/weather-analysis/metar/route'

test('METAR batch route combines multiple cities into one upstream request', async () => {
  const originalFetch = globalThis.fetch
  const upstreamUrls: string[] = []
  globalThis.fetch = async (input) => {
    upstreamUrls.push(String(input))
    return new Response(JSON.stringify([
      { icaoId: 'ZBAA', reportTime: new Date().toISOString(), rawOb: 'ZBAA 241200Z 00000KT CAVOK 20/10 Q1012' },
      { icaoId: 'ZUCK', reportTime: new Date().toISOString(), rawOb: 'ZUCK 241200Z 00000KT CAVOK 25/15 Q1010' },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const response = await GET(new Request('http://localhost/api/weather-analysis/metar?cityIds=4,6'))
    const payload = await response.json() as {
      success: boolean
      rowsByCityId: Record<string, unknown[]>
      errorsByCityId: Record<string, string>
    }
    assert.equal(response.status, 200)
    assert.equal(payload.success, true)
    assert.equal(upstreamUrls.length, 1)
    assert.equal(new URL(upstreamUrls[0]).searchParams.get('ids'), 'ZBAA,ZUCK')
    assert.deepEqual(Object.keys(payload.rowsByCityId).sort(), ['4', '6'])
    assert.deepEqual(payload.errorsByCityId, {})
  } finally {
    globalThis.fetch = originalFetch
  }
})
