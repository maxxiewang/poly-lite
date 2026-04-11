'use client'

import { useEffect, useState } from 'react'

import { cities } from './cities'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from './helpers'

export function useWeatherListClocks() {
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>({})
  const [currentDates, setCurrentDates] = useState<Record<number, string>>({})
  const [todayUrlDate, setTodayUrlDate] = useState<string>('')
  const [munichLocalTime, setMunichLocalTime] = useState<string>('--:--:--')
  const [madridLocalTime, setMadridLocalTime] = useState<string>('--:--:--')
  const [torontoLocalTime, setTorontoLocalTime] = useState<string>('--:--:--')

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
      setMunichLocalTime(formatLocalTime('Europe/Berlin'))
      setMadridLocalTime(formatLocalTime('Europe/Madrid'))
      setTorontoLocalTime(formatLocalTime('America/Toronto'))
    }

    updateTimes()
    const interval = setInterval(updateTimes, 1000)

    return () => clearInterval(interval)
  }, [])

  return {
    currentDates,
    currentTimes,
    madridLocalTime,
    munichLocalTime,
    todayUrlDate,
    torontoLocalTime,
  }
}
