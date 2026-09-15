import assert from 'node:assert/strict'
import test from 'node:test'

import { weatherCities } from '../app/weather/cities'

test('weather city regions and dashboard positions follow the configured session order', () => {
  const lucknow = weatherCities.find((city) => city.id === 13)
  assert.equal(lucknow?.region, 'asia')

  for (const region of ['asia', 'europe', 'america'] as const) {
    const cities = weatherCities.filter((city) => city.region === region)
    assert.ok(cities.length > 0)
    assert.deepEqual(cities.map((city) => city.displayOrder), [...cities.map((city) => city.displayOrder)].sort((left, right) => left - right))
  }

  const europe = weatherCities.filter((city) => city.region === 'europe').map((city) => city.id)
  assert.ok(europe.includes(42), 'Jeddah remains in the European session')
  assert.ok(europe.includes(17), 'Tel Aviv remains in the European session')
  assert.ok(europe.includes(44), 'Cape Town remains in the European session')
})
