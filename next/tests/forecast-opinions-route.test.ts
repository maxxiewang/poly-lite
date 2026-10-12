import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'

import { weatherCities } from '../app/weather/cities'
import { GET } from '../app/api/weather-dashboard/nwp/opinions/route'

test('NWP opinion roster contains exactly the archived 3+ score cities', async () => {
  const response = await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/opinions'))
  assert.equal(response.status, 200)
  const body = await response.json() as { cities: Array<{ cityId: number; score: number }> }
  assert.deepEqual(body.cities.map((city) => city.cityId), weatherCities.filter((city) => (city.experience.score ?? -1) >= 3)
    .map((city) => city.id))
  assert.ok(body.cities.every((city) => city.score >= 3))
})

test('NWP opinion route rejects invalid or unmonitored city IDs before reading archives', async () => {
  const invalid = await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/opinions?cityId=nope'))
  assert.equal(invalid.status, 400)
  const unmonitored = weatherCities.find((city) => (city.experience.score ?? -1) < 3)!
  const excluded = await GET(new NextRequest(`http://localhost/api/weather-dashboard/nwp/opinions?cityId=${unmonitored.id}`))
  assert.equal(excluded.status, 404)
})
