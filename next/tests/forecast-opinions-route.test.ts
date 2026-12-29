import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'

import { weatherCities } from '../app/weather/cities'
import { GET } from '../app/api/weather-dashboard/nwp/opinions/route'

test('NWP opinion roster contains only mainland and entry cities', async () => {
  const response = await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/opinions'))
  assert.equal(response.status, 200)
  const body = await response.json() as { cities: Array<{ cityId: number; score: number }> }
  assert.deepEqual(body.cities.map(city => city.cityId).sort((a, b) => a - b),
    [4, 5, 6, 7, 8, 10, 29, 30, 33, 37, 47, 48, 49])
})

test('NWP opinion route rejects invalid or unmonitored city IDs before reading archives', async () => {
  const invalid = await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/opinions?cityId=nope'))
  assert.equal(invalid.status, 400)
  const unmonitored = weatherCities.find((city) => (city.experience.score ?? -1) >= 3 && city.region === 'europe')!
  const excluded = await GET(new NextRequest(`http://localhost/api/weather-dashboard/nwp/opinions?cityId=${unmonitored.id}`))
  assert.equal(excluded.status, 404)
})
