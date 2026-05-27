/**
 * 天气数据定时调度器
 * 后端主动定时抓取 Wunderground 数据
 */

import { fetchAirportWeather, WundergroundWeatherData } from './wunderground-scraper'
import { fetchMetarData, MetarData } from './metar-scraper'
import { weatherCityRepository, type WeatherCityRow } from '@/database/repositories/weather-city-repository'
import { weatherDailyFetchControlRepository, type WeatherDailyFetchControlRow } from '@/database/repositories/weather-daily-fetch-control-repository'

interface WeatherDataWithHistory {
  current: WundergroundWeatherData
  history: WundergroundWeatherData[]
  lastFetch: number
  metar?: MetarData | null
  metarHistory?: MetarData[]
}

export interface ActiveWeatherCity {
  id: number
  legacyId: number | null
  nameEn: string
  nameCn: string
  airportCode: string
  wuPath: string | null
  timezone: string
  sortOrder: number
}

export interface WeatherFetchControlState {
  cityId: number
  targetDate: string
  shouldFetch: boolean
  reason: string | null
  updatedAt: string | null
}

type WeatherSchedulerGlobalState = {
  weatherStore: Map<string, WeatherDataWithHistory>
  weatherFetchControlStore: Map<number, WeatherFetchControlState>
  schedulerInterval: NodeJS.Timeout | null
  isFetching: boolean
}

const weatherSchedulerGlobal = globalThis as typeof globalThis & {
  __weatherSchedulerState__?: WeatherSchedulerGlobalState
}

const schedulerState = weatherSchedulerGlobal.__weatherSchedulerState__ ?? {
  weatherStore: new Map<string, WeatherDataWithHistory>(),
  weatherFetchControlStore: new Map<number, WeatherFetchControlState>(),
  schedulerInterval: null,
  isFetching: false,
}

weatherSchedulerGlobal.__weatherSchedulerState__ = schedulerState

// 内存存储最新天气数据
const weatherStore = schedulerState.weatherStore
const weatherFetchControlStore = schedulerState.weatherFetchControlStore

function getTargetDate(): string {
  return new Date().toISOString().split('T')[0]
}

function toFetchControlState(cityId: number, targetDate: string, row?: WeatherDailyFetchControlRow): WeatherFetchControlState {
  return {
    cityId,
    targetDate,
    shouldFetch: row ? Boolean(row.should_fetch) : true,
    reason: row?.reason ?? null,
    updatedAt: row?.updated_at ?? null,
  }
}

function toActiveWeatherCity(row: WeatherCityRow): ActiveWeatherCity | null {
  const airportCode = row.airport_code?.trim().toUpperCase()
  if (!airportCode) return null

  return {
    id: row.id,
    legacyId: row.legacy_id,
    nameEn: row.name_en,
    nameCn: row.name_cn,
    airportCode,
    wuPath: row.wu_path,
    timezone: row.timezone,
    sortOrder: row.sort_order,
  }
}

export function getActiveWeatherCities(): ActiveWeatherCity[] {
  return weatherCityRepository
    .listActive()
    .map((row) => toActiveWeatherCity(row))
    .filter((city): city is ActiveWeatherCity => Boolean(city))
}

export function getWeatherFetchControlStates(): WeatherFetchControlState[] {
  return Array.from(weatherFetchControlStore.values())
}

export function getWeatherFetchControlState(cityId: number): WeatherFetchControlState | null {
  return weatherFetchControlStore.get(cityId) || null
}

/**
 * 抓取所有机场数据
 */
async function fetchAllStations(): Promise<void> {
  if (schedulerState.isFetching) {
    console.log('[weather-scheduler] Previous fetch cycle is still running, skipping overlap')
    return
  }

  schedulerState.isFetching = true

  const cities = getActiveWeatherCities()
  const targetDate = getTargetDate()
  const nextFetchControlStore = new Map<number, WeatherFetchControlState>()
  try {
    for (const city of cities) {
      const station = city.airportCode
      const fetchControl = toFetchControlState(
        city.id,
        targetDate,
        weatherDailyFetchControlRepository.getByCityAndDate(city.id, targetDate),
      )
      nextFetchControlStore.set(city.id, fetchControl)
      weatherFetchControlStore.set(city.id, fetchControl)

      try {
        if (!fetchControl.shouldFetch) {
          console.log(`[weather-scheduler] Skipping ${station} (${city.nameEn}) because should_fetch=0 for ${targetDate}`)
          continue
        }

        if (!city.wuPath) {
          console.log(`[weather-scheduler] Skipping ${station} (${city.nameEn}) because wu_path is missing`)
          continue
        }

        console.log(`[weather-scheduler] Fetching ${station} (${city.nameEn})...`)
        const data = await fetchAirportWeather(station, city.wuPath)

        let metarData: MetarData | null = null
        try {
          metarData = await fetchMetarData(station)
        } catch (metarError) {
          console.error(`[weather-scheduler] Failed to fetch METAR for ${station}:`, metarError)
        }

        const existing = weatherStore.get(station)
        const history = existing ? [existing.current, ...existing.history].slice(0, 10) : []
        const metarHistory = existing && existing.metarHistory ? existing.metarHistory : []

        weatherStore.set(station, {
          current: data,
          history,
          lastFetch: Date.now(),
          metar: metarData,
          metarHistory: metarData ? [metarData, ...metarHistory].slice(0, 10) : metarHistory,
        })

        if (existing && existing.current.tempCurrent !== data.tempCurrent) {
          console.log(`[weather-scheduler] ⚠️ TEMPERATURE CHANGE for ${station}: ${existing.current.tempCurrent}°C → ${data.tempCurrent}°C`)
        }

        const metarInfo = metarData ? ` | METAR: ${metarData.temperature}°C` : ''
        console.log(`[weather-scheduler] ${station} updated: ${data.tempCurrent}°C${metarInfo}`)
      } catch (error) {
        console.error(`[weather-scheduler] Failed to fetch ${station}:`, error)
      }
    }

    weatherFetchControlStore.clear()
    nextFetchControlStore.forEach((value, key) => {
      weatherFetchControlStore.set(key, value)
    })
  } finally {
    schedulerState.isFetching = false
  }
}

/**
 * 启动定时调度器
 * @param intervalMs 抓取间隔（毫秒）
 */
export function startWeatherScheduler(intervalMs: number = 15000): void {
  if (schedulerState.schedulerInterval) {
    console.log('[weather-scheduler] Already running')
    return
  }

  console.log(`[weather-scheduler] Starting with interval ${intervalMs}ms`)

  // 立即执行一次
  fetchAllStations()

  // 定时执行
  schedulerState.schedulerInterval = setInterval(fetchAllStations, intervalMs)
}

/**
 * 停止定时调度器
 */
export function stopWeatherScheduler(): void {
  if (schedulerState.schedulerInterval) {
    clearInterval(schedulerState.schedulerInterval)
    schedulerState.schedulerInterval = null
    console.log('[weather-scheduler] Stopped')
  }
}

export function isWeatherSchedulerRunning(): boolean {
  return Boolean(schedulerState.schedulerInterval)
}

/**
 * 获取指定机场的最新数据
 */
export function getWeatherData(station: string): WeatherDataWithHistory | null {
  return weatherStore.get(station.toUpperCase()) || null
}

/**
 * 获取所有机场的最新数据
 */
export function getAllWeatherData(): Record<string, WeatherDataWithHistory> {
  return Object.fromEntries(weatherStore)
}

/**
 * 检查温度是否有变化
 */
export function hasTemperatureChanged(station: string): boolean {
  const data = weatherStore.get(station.toUpperCase())
  if (!data || data.history.length === 0) return false

  const current = data.current.tempCurrent
  const previous = data.history[0].tempCurrent

  return current !== previous
}

/**
 * 获取温度变化信息
 */
export function getTemperatureChange(station: string): {
  changed: boolean
  direction: 'up' | 'down' | null
  from: number | null
  to: number | null
} {
  const data = weatherStore.get(station.toUpperCase())
  if (!data || data.history.length === 0) {
    return { changed: false, direction: null, from: null, to: data?.current.tempCurrent || null }
  }

  const current = data.current.tempCurrent
  const previous = data.history[0].tempCurrent

  if (current === null || previous === null) {
    return { changed: false, direction: null, from: previous, to: current }
  }

  const changed = current !== previous

  return {
    changed,
    direction: changed ? (current > previous ? 'up' : 'down') : null,
    from: previous,
    to: current,
  }
}

export function getMetarTempChange(station: string): {
  changed: boolean
  direction: 'up' | null
  from: number | null
  to: number | null
} {
  const data = weatherStore.get(station.toUpperCase())
  if (!data || !data.metarHistory || data.metarHistory.length < 2) {
    return { changed: false, direction: null, from: null, to: data?.metar?.temperature ?? null }
  }

  const current = data.metar?.temperature ?? null
  const previous = data.metarHistory[1]?.temperature ?? null

  if (current === null || previous === null) {
    return { changed: false, direction: null, from: previous, to: current }
  }

  const isUp = current > previous

  return {
    changed: isUp,
    direction: isUp ? 'up' : null,
    from: previous,
    to: current,
  }
}
