import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createWeatherServer } from '../weather-mcp/server'
import { WeatherBackend } from '../weather-mcp/backend'
import { weatherCities } from '../app/weather/cities'

test('MCP five-minute tool is discoverable, read-only and callable over the actual protocol', async () => {
  const city = weatherCities.find((c) => c.timezone === 'Europe/Madrid')!
  const now = new Date('2026-10-24T18:00Z')
  let calls = 0
  const backend = new WeatherBackend(undefined, async (_url, init) => {
    calls++
    assert.equal(init?.method, 'GET')
    return Response.json({ cityId: city.id, date: '2026-10-24', timezone: city.timezone, now: now.toISOString(), captureError: null,
      snapshots: [{ capturedAtUtc: '2026-10-24T13:58:00Z', points: Array.from({ length: 7 }, (_, i) => ({ time: new Date(Date.parse('2026-10-24T14:00Z') + i * 300_000).toISOString(), temperature: 21 + i / 10 })) }],
      observations: [{ time: '2026-10-24T13:30:00Z', temperature: 21, firstSeenAt: '2026-10-24T13:35:00Z', rawText: 'mock' }], polls: [],
    })
  }, () => now)
  const server = createWeatherServer(backend)
  const client = new Client({ name: 'fine-protocol-offline', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  try {
    const tools = (await client.listTools()).tools
    assert.equal(tools.length, 8)
    const tool = tools.find((t) => t.name === 'get_five_minute_review')!
    assert.equal(tool.annotations?.readOnlyHint, true)
    assert.equal(tool.annotations?.destructiveHint, false)
    assert.ok(tool.inputSchema.properties?.checkpointLocal)
    const result = await client.callTool({ name: tool.name, arguments: { cityId: city.id, date: '2026-10-24', checkpointLocal: '16:00' } })
    assert.notEqual(result.isError, true)
    const content = result.content as Array<{ type: string; text: string }>
    const data = JSON.parse(content[0].text)
    assert.equal(data.status, 'available')
    assert.equal(data.review.forecastExceedsReference, true)
    assert.equal(data.captureTriggered, false)
    const invalid = await client.callTool({ name: tool.name, arguments: { cityId: city.id, date: '2026-10-24', checkpointLocal: '16:07' } })
    assert.equal(invalid.isError, true)
    assert.equal(calls, 1)
    const conflicting = await client.callTool({ name: tool.name, arguments: { cityId: city.id, checkpointLocal: '16:00', decisionAtUtc: now.toISOString() } })
    assert.equal(conflicting.isError, true)
    assert.match(JSON.stringify(conflicting.content), /INVALID_FINE_ARGUMENTS/)
    assert.equal(calls, 1)
  } finally { await client.close(); await server.close() }
})
