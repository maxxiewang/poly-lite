'use client'

import { useCallback, useEffect, useState } from 'react'

import { PCLayout } from '@/components/layout/PCLayout'
import { CityTimeListCard } from '@/app/weatherlist/components/CityTimeListCard'
import { cities } from '@/app/weatherlist/cities'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '@/app/weatherlist/helpers'

import { BeijingNwpAnalysisPanel } from './components/BeijingNwpAnalysisPanel'
import { AifsEnsembleDemoPanel } from './components/AifsEnsembleDemoPanel'
import { BuenosAiresNwpAnalysisPanel } from './components/BuenosAiresNwpAnalysisPanel'
import { MadridNwpAnalysisPanel } from './components/MadridNwpAnalysisPanel'
import { MexicoCityNwpAnalysisPanel } from './components/MexicoCityNwpAnalysisPanel'
import { MoscowNwpAnalysisPanel } from './components/MoscowNwpAnalysisPanel'
import { ParisNwpAnalysisPanel } from './components/ParisNwpAnalysisPanel'
import { TorontoNwpAnalysisPanel } from './components/TorontoNwpAnalysisPanel'
import { WarsawNwpAnalysisPanel } from './components/WarsawNwpAnalysisPanel'
import type {
  BeijingLlmAnalyzeResponse,
  BeijingNwpAnalysisResponse,
  BuenosAiresNwpAnalysisResponse,
  MadridNwpAnalysisResponse,
  MexicoCityNwpAnalysisResponse,
  MoscowNwpAnalysisResponse,
  ParisNwpAnalysisResponse,
  TorontoNwpAnalysisResponse,
  WarsawNwpAnalysisResponse,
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
  const [beijingLoading, setBeijingLoading] = useState(false)
  const [beijingError, setBeijingError] = useState<string | null>(null)
  const [beijingLlmData, setBeijingLlmData] = useState<BeijingLlmAnalyzeResponse['data'] | null>(null)
  const [beijingLlmLoading, setBeijingLlmLoading] = useState(false)
  const [beijingLlmError, setBeijingLlmError] = useState<string | null>(null)
  const [buenosAiresData, setBuenosAiresData] = useState<BuenosAiresNwpAnalysisResponse['data'] | null>(null)
  const [buenosAiresLoading, setBuenosAiresLoading] = useState(false)
  const [buenosAiresError, setBuenosAiresError] = useState<string | null>(null)
  const [madridData, setMadridData] = useState<MadridNwpAnalysisResponse['data'] | null>(null)
  const [madridLoading, setMadridLoading] = useState(false)
  const [madridError, setMadridError] = useState<string | null>(null)
  const [mexicoCityData, setMexicoCityData] = useState<MexicoCityNwpAnalysisResponse['data'] | null>(null)
  const [mexicoCityLoading, setMexicoCityLoading] = useState(false)
  const [mexicoCityError, setMexicoCityError] = useState<string | null>(null)
  const [moscowData, setMoscowData] = useState<MoscowNwpAnalysisResponse['data'] | null>(null)
  const [moscowLoading, setMoscowLoading] = useState(false)
  const [moscowError, setMoscowError] = useState<string | null>(null)
  const [parisData, setParisData] = useState<ParisNwpAnalysisResponse['data'] | null>(null)
  const [parisLoading, setParisLoading] = useState(false)
  const [parisError, setParisError] = useState<string | null>(null)
  const [torontoData, setTorontoData] = useState<TorontoNwpAnalysisResponse['data'] | null>(null)
  const [torontoLoading, setTorontoLoading] = useState(false)
  const [torontoError, setTorontoError] = useState<string | null>(null)
  const [showCityList, setShowCityList] = useState(false)
  const [warsawData, setWarsawData] = useState<WarsawNwpAnalysisResponse['data'] | null>(null)
  const [warsawLoading, setWarsawLoading] = useState(false)
  const [warsawError, setWarsawError] = useState<string | null>(null)
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks()
  const beijingUrl = `https://polymarket.com/event/highest-temperature-in-beijing-on-${todayUrlDate}`
  const buenosAiresUrl = `https://polymarket.com/event/highest-temperature-in-buenos-aires-on-${todayUrlDate}`
  const madridUrl = `https://polymarket.com/event/highest-temperature-in-madrid-on-${todayUrlDate}`
  const mexicoCityUrl = `https://polymarket.com/event/highest-temperature-in-mexico-city-on-${todayUrlDate}`
  const moscowUrl = `https://polymarket.com/event/highest-temperature-in-moscow-on-${todayUrlDate}`
  const parisUrl = `https://polymarket.com/event/highest-temperature-in-paris-on-${todayUrlDate}`
  const torontoUrl = `https://polymarket.com/event/highest-temperature-in-toronto-on-${todayUrlDate}`
  const warsawUrl = `https://polymarket.com/event/highest-temperature-in-warsaw-on-${todayUrlDate}`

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

  const loadMoscow = useCallback(async () => {
    try {
      setMoscowLoading(true)
      setMoscowError(null)
      const response = await fetch('/api/weather-analysis/moscow', { cache: 'no-store' })
      const payload = (await response.json()) as MoscowNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取莫斯科 NWP 数据')
      }
      setMoscowData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] moscow nwp load failed', loadError)
      setMoscowError(loadError instanceof Error ? loadError.message : '无法获取莫斯科 NWP 数据')
    } finally {
      setMoscowLoading(false)
    }
  }, [])

  const loadMexicoCity = useCallback(async () => {
    try {
      setMexicoCityLoading(true)
      setMexicoCityError(null)
      const response = await fetch('/api/weather-analysis/mexico-city', { cache: 'no-store' })
      const payload = (await response.json()) as MexicoCityNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取墨西哥城 NWP 数据')
      }
      setMexicoCityData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] mexico city nwp load failed', loadError)
      setMexicoCityError(loadError instanceof Error ? loadError.message : '无法获取墨西哥城 NWP 数据')
    } finally {
      setMexicoCityLoading(false)
    }
  }, [])

  const loadParis = useCallback(async () => {
    try {
      setParisLoading(true)
      setParisError(null)
      const response = await fetch('/api/weather-analysis/paris', { cache: 'no-store' })
      const payload = (await response.json()) as ParisNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取巴黎 NWP 数据')
      }
      setParisData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] paris nwp load failed', loadError)
      setParisError(loadError instanceof Error ? loadError.message : '无法获取巴黎 NWP 数据')
    } finally {
      setParisLoading(false)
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

  const loadWarsaw = useCallback(async () => {
    try {
      setWarsawLoading(true)
      setWarsawError(null)
      const response = await fetch('/api/weather-analysis/warsaw', { cache: 'no-store' })
      const payload = (await response.json()) as WarsawNwpAnalysisResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || '无法获取华沙 NWP 数据')
      }
      setWarsawData(payload.data)
    } catch (loadError) {
      console.error('[weather-analysis] warsaw nwp load failed', loadError)
      setWarsawError(loadError instanceof Error ? loadError.message : '无法获取华沙 NWP 数据')
    } finally {
      setWarsawLoading(false)
    }
  }, [])

  const renderLoadCard = (cityId: number, label: string, onLoad: () => void) => (
    <button
      type="button"
      onClick={onLoad}
      className="w-full rounded-2xl border border-gray-200 bg-white p-6 text-left shadow-sm transition-colors hover:border-teal-300 hover:bg-teal-50/40"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="text-base font-semibold text-gray-900">{label}</div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-lg font-bold tracking-wide text-teal-600">
            {currentTimes[cityId] || '--:--:--'}
          </div>
        </div>
      </div>
    </button>
  )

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
            <AifsEnsembleDemoPanel />
          </div>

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
            ) : beijingError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {beijingError || '当前没有可展示的北京 ZBAA 数据'}
              </div>
            ) : (
              renderLoadCard(4, '北京 ZBAA', () => void loadBeijing())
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
            ) : buenosAiresError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {buenosAiresError || '当前没有可展示的布宜诺斯艾利斯数据'}
              </div>
            ) : (
              renderLoadCard(24, '布宜诺斯艾利斯 SAEZ', () => void loadBuenosAires())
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
            ) : torontoError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {torontoError || '当前没有可展示的多伦多数据'}
              </div>
            ) : (
              renderLoadCard(26, '多伦多 CYYZ', () => void loadToronto())
            )}

            {moscowData ? (
              <MoscowNwpAnalysisPanel
                data={moscowData}
                loading={moscowLoading}
                error={moscowError}
                onRefresh={() => void loadMoscow()}
                href={moscowUrl}
              />
            ) : moscowLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载莫斯科 NWP 最高温意见...
              </div>
            ) : moscowError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {moscowError || '当前没有可展示的莫斯科数据'}
              </div>
            ) : (
              renderLoadCard(14, '莫斯科 UUWW', () => void loadMoscow())
            )}

            {warsawData ? (
              <WarsawNwpAnalysisPanel
                data={warsawData}
                loading={warsawLoading}
                error={warsawError}
                onRefresh={() => void loadWarsaw()}
                href={warsawUrl}
              />
            ) : warsawLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载华沙 NWP 最高温意见...
              </div>
            ) : warsawError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {warsawError || '当前没有可展示的华沙数据'}
              </div>
            ) : (
              renderLoadCard(18, '华沙 EPWA', () => void loadWarsaw())
            )}

            {parisData ? (
              <ParisNwpAnalysisPanel
                data={parisData}
                loading={parisLoading}
                error={parisError}
                onRefresh={() => void loadParis()}
                href={parisUrl}
              />
            ) : parisLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载巴黎 NWP 最高温意见...
              </div>
            ) : parisError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {parisError || '当前没有可展示的巴黎数据'}
              </div>
            ) : (
              renderLoadCard(19, '巴黎 LFPG', () => void loadParis())
            )}

            {mexicoCityData ? (
              <MexicoCityNwpAnalysisPanel
                data={mexicoCityData}
                loading={mexicoCityLoading}
                error={mexicoCityError}
                onRefresh={() => void loadMexicoCity()}
                href={mexicoCityUrl}
              />
            ) : mexicoCityLoading ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm text-gray-500">
                正在加载墨西哥城 NWP 最高温意见...
              </div>
            ) : mexicoCityError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {mexicoCityError || '当前没有可展示的墨西哥城数据'}
              </div>
            ) : (
              renderLoadCard(34, '墨西哥城 MMMX', () => void loadMexicoCity())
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
            ) : madridError ? (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
                {madridError || '当前没有可展示的马德里数据'}
              </div>
            ) : (
              renderLoadCard(22, '马德里 LEMD', () => void loadMadrid())
            )}
          </div>
        </div>
      </div>
    </PCLayout>
  )
}
