/**
 * 天气数据定时调度器
 * 后端主动定时抓取 Wunderground 数据
 */

import { fetchAirportWeather, WundergroundWeatherData } from './wunderground-scraper'

interface WeatherDataWithHistory {
  current: WundergroundWeatherData
  history: WundergroundWeatherData[] // 保留最近10条历史
  lastFetch: number
}

// 内存存储最新天气数据
const weatherStore = new Map<string, WeatherDataWithHistory>()

// 定时任务句柄
let schedulerInterval: NodeJS.Timeout | null = null

/**
 * 抓取所有机场数据
 */
async function fetchAllStations(): Promise<void> {
  const stations = ['EFHK', 'FACT', 'EGLC', 'LIMC']

  for (const station of stations) {
    try {
      console.log(`[weather-scheduler] Fetching ${station}...`)
      const data = await fetchAirportWeather(station)

      const existing = weatherStore.get(station)
      const history = existing ? [existing.current, ...existing.history].slice(0, 10) : []

      weatherStore.set(station, {
        current: data,
        history,
        lastFetch: Date.now(),
      })

      // 检查温度变化
      if (existing && existing.current.tempCurrent !== data.tempCurrent) {
        console.log(`[weather-scheduler] ⚠️ TEMPERATURE CHANGE for ${station}: ${existing.current.tempCurrent}°C → ${data.tempCurrent}°C`)
      }

      console.log(`[weather-scheduler] ${station} updated: ${data.tempCurrent}°C`)
    } catch (error) {
      console.error(`[weather-scheduler] Failed to fetch ${station}:`, error)
    }
  }
}

/**
 * 启动定时调度器
 * @param intervalMs 抓取间隔（毫秒）
 */
export function startWeatherScheduler(intervalMs: number = 15000): void {
  if (schedulerInterval) {
    console.log('[weather-scheduler] Already running')
    return
  }

  console.log(`[weather-scheduler] Starting with interval ${intervalMs}ms`)

  // 立即执行一次
  fetchAllStations()

  // 定时执行
  schedulerInterval = setInterval(fetchAllStations, intervalMs)
}

/**
 * 停止定时调度器
 */
export function stopWeatherScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval)
    schedulerInterval = null
    console.log('[weather-scheduler] Stopped')
  }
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
export function getTemperatureChange(station: string): { changed: boolean; from: number | null; to: number | null } {
  const data = weatherStore.get(station.toUpperCase())
  if (!data || data.history.length === 0) {
    return { changed: false, from: null, to: data?.current.tempCurrent || null }
  }

  const current = data.current.tempCurrent
  const previous = data.history[0].tempCurrent

  return {
    changed: current !== previous,
    from: previous,
    to: current,
  }
}
