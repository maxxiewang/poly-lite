/**
 * 天气数据内存缓存服务
 * 服务端内存缓存，前端无法直接访问
 */

import { WundergroundWeatherData, fetchAirportWeather } from './wunderground-scraper'

interface CacheEntry {
  data: WundergroundWeatherData
  fetchedAt: number
}

// 服务端内存缓存
const weatherCache = new Map<string, CacheEntry>()

// 默认缓存时间：15秒
const DEFAULT_CACHE_TTL = 15000

/**
 * 获取天气数据（带缓存）
 * @param station 机场代码
 * @param forceRefresh 强制刷新
 */
export async function getCachedWeather(
  station: string,
  forceRefresh: boolean = false
): Promise<WundergroundWeatherData> {
  const cacheKey = station.toUpperCase()
  const now = Date.now()
  const cached = weatherCache.get(cacheKey)

  // 检查缓存是否有效
  if (!forceRefresh && cached) {
    const age = now - cached.fetchedAt
    if (age < DEFAULT_CACHE_TTL) {
      console.log(`[weather-cache] Cache hit for ${station}, age: ${age}ms`)
      return {
        ...cached.data,
        source: `${cached.data.source} (cached)`,
      }
    }
    console.log(`[weather-cache] Cache expired for ${station}, age: ${age}ms`)
  }

  // 重新抓取
  console.log(`[weather-cache] Fetching fresh data for ${station}`)
  const freshData = await fetchAirportWeather(station)
  
  // 存入缓存
  weatherCache.set(cacheKey, {
    data: freshData,
    fetchedAt: now,
  })

  return freshData
}

/**
 * 清除指定机场的缓存
 */
export function clearWeatherCache(station?: string): void {
  if (station) {
    weatherCache.delete(station.toUpperCase())
    console.log(`[weather-cache] Cleared cache for ${station}`)
  } else {
    weatherCache.clear()
    console.log('[weather-cache] Cleared all cache')
  }
}

/**
 * 获取缓存统计信息
 */
export function getCacheStats(): { station: string; age: number }[] {
  const now = Date.now()
  return Array.from(weatherCache.entries()).map(([station, entry]) => ({
    station,
    age: now - entry.fetchedAt,
  }))
}
