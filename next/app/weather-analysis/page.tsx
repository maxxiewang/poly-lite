'use client'

import { useCallback, useEffect, useState } from 'react'

import { PCLayout } from '@/components/layout/PCLayout'
import { CityTimeListCard } from '@/app/weatherlist/components/CityTimeListCard'
import { cities } from '@/app/weatherlist/cities'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '@/app/weatherlist/helpers'

import { BeijingNwpAnalysisPanel } from './components/BeijingNwpAnalysisPanel'
import { BuenosAiresNwpAnalysisPanel } from './components/BuenosAiresNwpAnalysisPanel'
import { MadridNwpAnalysisPanel } from './components/MadridNwpAnalysisPanel'
import { TorontoNwpAnalysisPanel } from './components/TorontoNwpAnalysisPanel'
import type {
  BeijingLlmAnalyzeResponse,
  BeijingNwpAnalysisResponse,
  BuenosAiresNwpAnalysisResponse,
  MadridNwpAnalysisResponse,
  TorontoNwpAnalysisResponse,
} from './types'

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
  const [beijingData, setBeijingData] = useState<BeijingNwpAnalysisResponse['data'] | null>(null)
  const [beijingLoading, setBeijingLoading] = useState(true)
  const [beijingError, setBeijingError] = useState<string | null>(null)
  const [beijingLlmData, setBeijingLlmData] = useState<BeijingLlmAnalyzeResponse['data'] | null>(null)
  const [beijingLlmLoading, setBeijingLlmLoading] = useState(false)
  const [beijingLlmError, setBeijingLlmError] = useState<string | null>(null)
  const [buenosAiresData, setBuenosAiresData] = useState<BuenosAiresNwpAnalysisResponse['data'] | null>(null)
  const [buenosAiresLoading, setBuenosAiresLoading] = useState(true)
  const [buenosAiresError, setBuenosAiresError] = useState<string | null>(null)
  const [madridData, setMadridData] = useState<MadridNwpAnalysisResponse['data'] | null>(null)
  const [madridLoading, setMadridLoading] = useState(true)
  const [madridError, setMadridError] = useState<string | null>(null)
  const [torontoData, setTorontoData] = useState<TorontoNwpAnalysisResponse['data'] | null>(null)
  const [torontoLoading, setTorontoLoading] = useState(true)
  const [torontoError, setTorontoError] = useState<string | null>(null)
  const [showCityList, setShowCityList] = useState(false)
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks()
  const beijingUrl = `https://polymarket.com/event/highest-temperature-in-beijing-on-${todayUrlDate}`
  const buenosAiresUrl = `https://polymarket.com/event/highest-temperature-in-buenos-aires-on-${todayUrlDate}`
  const madridUrl = `https://polymarket.com/event/highest-temperature-in-madrid-on-${todayUrlDate}`
  const torontoUrl = `https://polymarket.com/event/highest-temperature-in-toronto-on-${todayUrlDate}`

  const loadBeijing = useCallback(async () => {
    try {
      setBeijingLoading(true)
      setBeijingError(null)
      const response = await fetch('/api/weather-analysis/beijing', { cache: 'no-store' })
      const payload = (await response.json()) as BeijingNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取北京 ZBAA NWP 数据')
      }
      setBeijingData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] beijing nwp load failed', loadError)
      setBeijingError(loadError instanceof Error ? loadError.message : '无法获取北京 ZBAA NWP 数据')
    } finally {
      setBeijingLoading(false)
    }
  }, [])

  const loadBeijingLlm = useCallback(async () => {
    try {
      setBeijingLlmLoading(true)
      setBeijingLlmError(null)
      const response = await fetch('/api/weather/beijing/llm-analyze', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as BeijingLlmAnalyzeResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法运行北京 ZBAA 6h LLM 分析')
      }
      setBeijingLlmData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] beijing llm load failed', loadError)
      setBeijingLlmError(loadError instanceof Error ? loadError.message : '无法运行北京 ZBAA 6h LLM 分析')
    } finally {
      setBeijingLlmLoading(false)
    }
  }, [])

  const loadBuenosAires = useCallback(async () => {
    try {
      setBuenosAiresLoading(true)
      setBuenosAiresError(null)
      const response = await fetch('/api/weather-analysis/buenos-aires', { cache: 'no-store' })
      const payload = (await response.json()) as BuenosAiresNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取布宜诺斯艾利斯 NWP 数据')
      }
      setBuenosAiresData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] buenos aires nwp load failed', loadError)
      setBuenosAiresError(loadError instanceof Error ? loadError.message : '无法获取布宜诺斯艾利斯 NWP 数据')
    } finally {
      setBuenosAiresLoading(false)
    }
  }, [])

  const loadMadrid = useCallback(async () => {
    try {
      setMadridLoading(true)
      setMadridError(null)
      const response = await fetch('/api/weather-analysis/madrid', { cache: 'no-store' })
      const payload = (await response.json()) as MadridNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取马德里 NWP 数据')
      }
      setMadridData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] madrid nwp load failed', loadError)
      setMadridError(loadError instanceof Error ? loadError.message : '无法获取马德里 NWP 数据')
    } finally {
      setMadridLoading(false)
    }
  }, [])

  const loadToronto = useCallback(async () => {
    try {
      setTorontoLoading(true)
      setTorontoError(null)
      const response = await fetch('/api/weather-analysis/toronto', { cache: 'no-store' })
      const payload = (await response.json()) as TorontoNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取多伦多 NWP 数据')
      }
      setTorontoData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] toronto nwp load failed', loadError)
      setTorontoError(loadError instanceof Error ? loadError.message : '无法获取多伦多 NWP 数据')
    } finally {
      setTorontoLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadBeijing()
    void loadBuenosAires()
    void loadMadrid()
    void loadToronto()
  }, [loadBeijing, loadBuenosAires, loadMadrid, loadToronto])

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

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            {beijingData ? (
              <BeijingNwpAnalysisPanel
                data={beijingData}
                loading={beijingLoading}
                error={beijingError}
                llmData={beijingLlmData}
                llmLoading={beijingLlmLoading}
                llmError={beijingLlmError}
                onRefresh={() => void loadBeijing()}
                onRunLlm={() => void loadBeijingLlm()}
                href={beijingUrl}
              />
            ) : beijingLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载北京 ZBAA NWP 最高温意见...
              </div>
            ) : (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {beijingError || '当前没有可展示的北京 ZBAA 数据'}
              </div>
            )}

            {buenosAiresData ? (
              <BuenosAiresNwpAnalysisPanel
                data={buenosAiresData}
                loading={buenosAiresLoading}
                error={buenosAiresError}
                onRefresh={() => void loadBuenosAires()}
                href={buenosAiresUrl}
              />
            ) : buenosAiresLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载布宜诺斯艾利斯 NWP 最高温意见...
              </div>
            ) : (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {buenosAiresError || '当前没有可展示的布宜诺斯艾利斯数据'}
              </div>
            )}

            {torontoData ? (
              <TorontoNwpAnalysisPanel
                data={torontoData}
                loading={torontoLoading}
                error={torontoError}
                onRefresh={() => void loadToronto()}
                href={torontoUrl}
              />
            ) : torontoLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载多伦多 NWP 最高温意见...
              </div>
            ) : (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {torontoError || '当前没有可展示的多伦多数据'}
              </div>
            )}

            {madridData ? (
              <MadridNwpAnalysisPanel
                data={madridData}
                loading={madridLoading}
                error={madridError}
                onRefresh={() => void loadMadrid()}
                href={madridUrl}
              />
            ) : madridLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载马德里 NWP 最高温意见...
              </div>
            ) : (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {madridError || '当前没有可展示的马德里数据'}
              </div>
            )}
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
