import { weatherCities } from '../app/weather/cities'

type Rule = { id: number; threshold: number; minutes: number; tier: 'A' | 'B' }
const entries: Rule[] = [
  { id: 49, threshold: .80, minutes: 30, tier: 'A' },
  { id: 6, threshold: .80, minutes: 30, tier: 'A' },
  { id: 18, threshold: .80, minutes: 30, tier: 'A' },
  { id: 36, threshold: .79, minutes: 60, tier: 'A' },
  { id: 33, threshold: .78, minutes: 40, tier: 'B' },
  { id: 8, threshold: .75, minutes: 45, tier: 'B' },
  { id: 32, threshold: .81, minutes: 60, tier: 'B' },
  { id: 37, threshold: .80, minutes: 45, tier: 'B' },
]

export const cities = entries.map(({id, ...rule}) => {
  const city = weatherCities.find(c => c.id === id)
  if (!city) throw new Error('Missing weather entry city ' + id)
  return { ...city, ...rule }
})
