'use client'

import { useEffect, useState } from 'react'

import { PCLayout } from '@/components/layout/PCLayout'

import { cities } from '../weatherlist/cities'
import { CityTimeListCard } from '../weatherlist/components/CityTimeListCard'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '../weatherlist/helpers'

export default function WeatherAnalysisPage() {
  const [showCityList, setShowCityList] = useState(true)
  const [todayUrlDate] = useState(() => getFormattedDateForUrl())
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>(() => {
    const times: Record<number, string> = {}
    cities.forEach((city) => {
      times[city.id] = formatLocalTime(city.timezone)
    })
    return times
  })
  const [currentDates, setCurrentDates] = useState<Record<number, string>>(() => {
    const dates: Record<number, string> = {}
    cities.forEach((city) => {
      dates[city.id] = formatLocalDate(city.timezone)
    })
    return dates
  })

  useEffect(() => {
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

    const interval = setInterval(updateTimes, 1000)
    return () => clearInterval(interval)
  }, [])

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-80px)]">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
          <CityTimeListCard
            expanded={showCityList}
            onToggle={() => setShowCityList((value) => !value)}
            cities={cities}
            currentDates={currentDates}
            currentTimes={currentTimes}
            todayUrlDate={todayUrlDate}
          />
        </div>
      </div>
    </PCLayout>
  )
}
