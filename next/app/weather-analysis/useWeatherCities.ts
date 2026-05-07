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

type TradingNoteResponse = {
  success: boolean
  tradingNotesLog?: string
  tradingNoteUpdatedAt?: string
  tradingLog?: NonNullable<City['tradingLogs']>[number]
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

  async function appendTradingNote(cityId: number, note: string) {
    const response = await fetch(`/api/weather-cities/${cityId}/trading-notes`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ note }),
    })
    const payload = await readJsonResponse<TradingNoteResponse>(response)
    if (!response.ok || !payload.success || typeof payload.tradingNotesLog !== 'string') {
      throw new Error(payload.detail || payload.error || '无法保存交易感想')
    }

    setWeatherCities((current) =>
      current.map((city) =>
        city.id === cityId
          ? {
              ...city,
              tradingNotesLog: payload.tradingNotesLog,
              tradingLogs: payload.tradingLog
                ? [payload.tradingLog, ...(city.tradingLogs ?? [])]
                : city.tradingLogs,
            }
          : city,
      ),
    )
  }

  return {
    appendTradingNote,
    cities: weatherCities,
    weatherCitiesError,
    weatherCitiesLoading,
  }
}
