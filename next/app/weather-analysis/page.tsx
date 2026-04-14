'use client'

import { useEffect, useState } from 'react'

import { PCLayout } from '@/components/layout/PCLayout'
import { CityTimeListCard } from '@/app/weatherlist/components/CityTimeListCard'
import { cities } from '@/app/weatherlist/cities'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '@/app/weatherlist/helpers'
import type { City } from '@/app/weatherlist/types'

import { WeatherMarketRankingCard } from './components/WeatherMarketRankingCard'

type MarketCard = {
  city: City
  slug: string
  href: string
  success: boolean
  error?: string
  data?: {
    topMarkets: Array<{
      id: string
      label: string
      question: string
      slug: string
      yesPrice: number | null
    }>
  }
}

type WeatherMarketRankingResponse = {
  success: boolean
  cards?: MarketCard[]
  error?: string
  detail?: string
}

type TomorrowForecastResponse = {
  success: boolean
  data?: {
    cityId: number
    date: string
    resolvedLocation: string
    coordinates: {
      lat: number | null
      lon: number | null
    }
    todayHighTempC: number | null
    todayLowTempC: number | null
    todayAvgTempC: number | null
    peakTimeLocal: string | null
    peakHours: Array<{
      time: string
      localTime: string
      temperature: number | null
      apparent: number | null
    }>
  }
  error?: string
  detail?: string
}

function useCityTimeClocks() {
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>({})
  const [currentDates, setCurrentDates] = useState<Record<number, string>>({})
  const [todayUrlDate, setTodayUrlDate] = useState<string>('')

  useEffect(() => {
    setTodayUrlDate(getFormattedDateForUrl())

    const updateTimes = () => {
      const times: Record<number, string> = {}
      const dates: Record<number, string> = {}

      cities.forEach((city) => {
        times[city.id] = formatLocalTime(city.timezone)
        dates[city.id] = formatLocalDate(city.timezone)
      })

      setCurrentTimes(times)
      setCurrentDates(dates)
    }

    updateTimes()
    const interval = setInterval(updateTimes, 1000)
    return () => clearInterval(interval)
  }, [])

  return { currentDates, currentTimes, todayUrlDate }
}

export default function WeatherAnalysisPage() {
  const [cards, setCards] = useState<MarketCard[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showCityList, setShowCityList] = useState(false)
  const [expandedMap, setExpandedMap] = useState<Record<number, boolean>>({})
  const [refreshingMap, setRefreshingMap] = useState<Record<number, boolean>>({})
  const [tomorrowLoadingMap, setTomorrowLoadingMap] = useState<Record<number, boolean>>({})
  const [tomorrowErrorMap, setTomorrowErrorMap] = useState<Record<number, string | null>>({})
  const [tomorrowDataMap, setTomorrowDataMap] = useState<Record<number, NonNullable<TomorrowForecastResponse['data']> | null>>({})
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks()
  const fallbackCities = cities
  const loadingCards: MarketCard[] = fallbackCities.map((city) => ({
    city,
    href: '#',
    slug: '',
    success: false,
  }))
  const visibleCards = cards.length ? cards.map((card) => card.city.id) : fallbackCities.map((city) => city.id)
  const allExpanded = visibleCards.length > 0 && visibleCards.every((id) => expandedMap[id] ?? true)

  useEffect(() => {
    if (!todayUrlDate) return

    const loadCards = async () => {
      try {
        setLoading(true)
        setError(null)
        const response = await fetch(`/api/weather-analysis/market-rankings?date=${todayUrlDate}`, {
          cache: 'no-store',
        })
        const payload = (await response.json()) as WeatherMarketRankingResponse
        if (!response.ok || !payload.success || !payload.cards) {
          throw new Error(payload.detail || payload.error || '无法获取天气盘口排行')
        }
        const nextCards = payload.cards

        setCards(nextCards)
        setExpandedMap((current) => {
          const next = { ...current }
          nextCards.forEach((card) => {
            if (next[card.city.id] === undefined) next[card.city.id] = true
          })
          return next
        })
      } catch (loadError) {
        console.error('[weather-analysis] failed to load market rankings', loadError)
        setError(loadError instanceof Error ? loadError.message : '无法获取天气盘口排行')
      } finally {
        setLoading(false)
      }
    }

    void loadCards()
  }, [todayUrlDate])

  const refreshCityCard = async (cityId: number) => {
    if (!todayUrlDate) return

    try {
      setRefreshingMap((current) => ({ ...current, [cityId]: true }))
      const response = await fetch(`/api/weather-analysis/market-rankings?date=${todayUrlDate}&cityId=${cityId}`, {
        cache: 'no-store',
      })
      const payload = (await response.json()) as WeatherMarketRankingResponse
      if (!response.ok || !payload.success || !payload.cards?.length) {
        throw new Error(payload.detail || payload.error || '无法刷新该城市盘口')
      }

      const refreshedCard = payload.cards[0]
      setCards((current) => current.map((card) => (card.city.id === cityId ? refreshedCard : card)))
    } catch (refreshError) {
      console.error('[weather-analysis] failed to refresh city market rankings', cityId, refreshError)
      setCards((current) =>
        current.map((card) =>
          card.city.id === cityId
            ? { ...card, success: false, error: refreshError instanceof Error ? refreshError.message : '无法刷新该城市盘口' }
            : card,
        ),
      )
    } finally {
      setRefreshingMap((current) => ({ ...current, [cityId]: false }))
    }
  }

  const loadTomorrowForecast = async (cityId: number) => {
    if (tomorrowLoadingMap[cityId]) return
    try {
      setTomorrowLoadingMap((current) => ({ ...current, [cityId]: true }))
      setTomorrowErrorMap((current) => ({ ...current, [cityId]: null }))
      const response = await fetch(`/api/weather-analysis/tomorrow-forecast?cityId=${cityId}`, {
        cache: 'no-store',
      })
      const payload = (await response.json()) as TomorrowForecastResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取 Tomorrow.io 预测')
      }

      setTomorrowDataMap((current) => ({ ...current, [cityId]: payload.data! }))
    } catch (tomorrowError) {
      console.error('[weather-analysis] failed to load tomorrow forecast', cityId, tomorrowError)
      setTomorrowErrorMap((current) => ({
        ...current,
        [cityId]: tomorrowError instanceof Error ? tomorrowError.message : '无法获取 Tomorrow.io 预测',
      }))
    } finally {
      setTomorrowLoadingMap((current) => ({ ...current, [cityId]: false }))
    }
  }

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)] bg-stone-50">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <CityTimeListCard
            expanded={showCityList}
            onToggle={() => setShowCityList((value) => !value)}
            cities={cities}
            currentDates={currentDates}
            currentTimes={currentTimes}
            todayUrlDate={todayUrlDate}
          />

          {error ? (
            <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
              {error}
            </div>
          ) : null}

          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={() =>
                setExpandedMap((current) =>
                  visibleCards.reduce<Record<number, boolean>>((next, id) => {
                    next[id] = !allExpanded
                    return next
                  }, { ...current }),
                )
              }
              className="inline-flex items-center rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:border-teal-200 hover:text-teal-700"
            >
              {allExpanded ? '全部折叠' : '全部展开'}
            </button>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            {(loading && !cards.length
              ? loadingCards
              : cards
            ).map((card) => (
              <WeatherMarketRankingCard
                key={`${card.city.id}-${card.href}`}
                city={card.city}
                href={card.href}
                expanded={expandedMap[card.city.id] ?? true}
                onToggle={() =>
                  setExpandedMap((current) => ({
                    ...current,
                    [card.city.id]: !(current[card.city.id] ?? true),
                  }))
                }
                onRefresh={() => void refreshCityCard(card.city.id)}
                onLoadTomorrow={() => void loadTomorrowForecast(card.city.id)}
                localDate={currentDates[card.city.id]}
                localTime={currentTimes[card.city.id]}
                loading={(loading && !card.data) || Boolean(refreshingMap[card.city.id])}
                error={!loading && !card.success ? card.error || '暂无盘口数据' : null}
                tomorrowLoading={Boolean(tomorrowLoadingMap[card.city.id])}
                tomorrowError={tomorrowErrorMap[card.city.id] ?? null}
                tomorrowData={tomorrowDataMap[card.city.id] ?? null}
                topMarkets={card.data?.topMarkets}
              />
            ))}
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
