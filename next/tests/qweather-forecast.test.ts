import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import test from 'node:test'

import { createQWeatherJwt, parseQWeatherHours } from '../app/api/weather-dashboard/nwp/qweather'

test('QWeather JWT uses the configured credential and a valid Ed25519 signature', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const issuedAt = 1_800_000_000
  const token = createQWeatherJwt('QDEVELOPER', 'PROJECT123', 'KEYID12345',
    Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })), issuedAt)
  const [header, payload, signature] = token.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), { alg: 'EdDSA', kid: 'KEYID12345' })
  assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url').toString()), {
    iss: 'QDEVELOPER', sub: 'PROJECT123', iat: issuedAt - 30, exp: issuedAt + 870,
  })
  assert.equal(verify(null, Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')), true)
})

test('QWeather UTC forecast hours align to the airport local market date', () => {
  const points = parseQWeatherHours([
    { forecastTime: '2026-09-29T06:00:00Z', temperature: { value: 28.4, unit: '°C' } },
    { forecastTime: '2026-09-28T23:00:00Z', temperature: { value: 17.2, unit: '°C' } },
    { forecastTime: '2026-09-29T16:00:00Z', temperature: { value: 20.1, unit: '°C' } },
    { forecastTime: '2026-09-29T05:00:00Z', temperature: { value: 82, unit: '°F' } },
  ], 'Asia/Shanghai', '2026-09-29')

  assert.deepEqual(points, [
    { time: '2026-09-29T07:00', temperature: 17.2, forecastAtUtc: '2026-09-28T23:00:00.000Z' },
    { time: '2026-09-29T14:00', temperature: 28.4, forecastAtUtc: '2026-09-29T06:00:00.000Z' },
  ])
})
