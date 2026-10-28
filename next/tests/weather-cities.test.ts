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

test('dashboard order and user-provided scores match the configured regional ranking', () => {
  assert.deepEqual(weatherCities.filter((city) => city.region === 'asia').map((city) => city.id), [3, 49, 50, 51, 8, 9, 5, 6, 1, 2, 4, 11, 13, 39, 7, 48, 10, 12, 40, 52, 53])
  assert.deepEqual(weatherCities.filter((city) => city.region === 'europe').map((city) => city.id), [17, 16, 22, 18, 23, 14, 43, 44, 20, 21, 45, 15, 42, 19])
  assert.deepEqual(weatherCities.filter((city) => city.region === 'america').map((city) => city.id), [24, 30, 25, 26, 47, 33, 29, 36, 37, 31, 32, 34, 28, 35, 38, 27])
  const idsWithScore = (score: number) => weatherCities.filter((city) => city.experience.score === score)
    .map((city) => city.id).sort((a, b) => a - b)
  assert.deepEqual(idsWithScore(5), [6, 18, 31, 32, 33, 34, 47, 49])
  assert.deepEqual(idsWithScore(4), [8, 16, 20, 26, 29, 30, 35, 37, 51])
  assert.deepEqual(idsWithScore(3), [2, 36, 44, 50])
  assert.equal(idsWithScore(2).length, 30)
  assert.ok(weatherCities.every((city) => [2, 3, 4, 5].includes(city.experience.score!)))
})
