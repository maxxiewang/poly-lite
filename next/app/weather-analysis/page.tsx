'use client'

import { useCallback, useEffect, useState } from 'react'

import { PCLayout } from '@/components/layout/PCLayout'
import { CityTimeListCard } from '@/app/weatherlist/components/CityTimeListCard'
import { cities } from '@/app/weatherlist/cities'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '@/app/weatherlist/helpers'

import { MadridNwpAnalysisPanel } from './components/MadridNwpAnalysisPanel'
import type { MadridNwpAnalysisResponse } from './types'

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
  const [data, setData] = useState<MadridNwpAnalysisResponse['data'] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showCityList, setShowCityList] = useState(false)
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks()

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const response = await fetch('/api/weather-analysis/madrid', { cache: 'no-store' })
      const payload = (await response.json()) as MadridNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取马德里 NWP 数据')
      }
      setData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] madrid nwp load failed', loadError)
      setError(loadError instanceof Error ? loadError.message : '无法获取马德里 NWP 数据')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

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

          <div className="mt-4">
            {data ? (
              <MadridNwpAnalysisPanel data={data} loading={loading} error={error} onRefresh={() => void load()} />
            ) : loading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载马德里 NWP 最高温意见...
              </div>
            ) : (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {error || '当前没有可展示的数据'}
              </div>
            )}
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
