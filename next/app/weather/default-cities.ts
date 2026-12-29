import { weatherCities } from './cities'
import { cities as entryCities } from '../../weather-entry/cities'

const entryIds = new Set(entryCities.map(city => city.id))
export const defaultWeatherCities = weatherCities.filter(city =>
  entryIds.has(city.id) || (city.country === '中国' && city.timezone === 'Asia/Shanghai')
)
