import { weatherCities } from '../app/weather/cities'

const entries = new Map([
  [49, 90], [6, 90],
  [44, 93],
  [33, 90], [29, 90], [47, 91], [37, 90],
])

export const cities = weatherCities.flatMap(city => {
  const threshold = entries.get(city.id)
  return threshold === undefined ? [] : [{ ...city, threshold: threshold / 100 }]
})
if (cities.length !== entries.size) throw new Error('Weather entry city configuration mismatch')
