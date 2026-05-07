'use client'

import { useEffect, useState } from 'react'

import { cities as staticCities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'

type WeatherCitiesResponse = {
  success: boolean
  cities?: City[]
  error?: string
  detail?: string
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const text = await response.text()
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 160)}`)
  }
}

export function useWeatherCities() {
  const [weatherCities, setWeatherCities] = useState<City[]>(staticCities)
  const [weatherCitiesError, setWeatherCitiesError] = useState<string | null>(null)
  const [weatherCitiesLoading, setWeatherCitiesLoading] = useState(true)

  useEffect(() => {
    let cancelled = false

    async function loadWeatherCities() {
      try {
        setWeatherCitiesLoading(true)
        const response = await fetch('/api/weather-cities', { cache: 'no-store' })
        const payload = await readJsonResponse<WeatherCitiesResponse>(response)
        if (!response.ok || !payload.success || !payload.cities?.length) {
          throw new Error(payload.detail || payload.error || '无法获取城市站列表')
        }

        if (!cancelled) {
          setWeatherCities(payload.cities)
          setWeatherCitiesError(null)
        }
      } catch (error) {
        console.error('[weather-analysis] failed to load weather cities, using static fallback', error)
        if (!cancelled) {
          setWeatherCities(staticCities)
          setWeatherCitiesError(error instanceof Error ? error.message : '无法获取城市站列表')
        }
      } finally {
        if (!cancelled) {
          setWeatherCitiesLoading(false)
        }
      }
    }

    void loadWeatherCities()
    return () => {
      cancelled = true
    }
  }, [])

  return {
    cities: weatherCities,
    weatherCitiesError,
    weatherCitiesLoading,
  }
}
