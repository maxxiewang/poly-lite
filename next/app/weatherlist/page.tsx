'use client'

import { useCallback, useState } from 'react'

import { PCLayout } from '@/components/layout/PCLayout'

import { cities } from './cities'
import { BeijingWeatherCard } from './components/BeijingWeatherCard'
import { ChengduWeatherCard } from './components/ChengduWeatherCard'
import { CityTimeListCard } from './components/CityTimeListCard'
import { MadridWeatherCard } from './components/MadridWeatherCardCompact'
import { MunichWeatherCard } from './components/MunichWeatherCard'
import { TorontoWeatherCard } from './components/TorontoWeatherCard'
import type {
  BeijingLlmAnalyzeResponse,
  BeijingWeatherResponse,
  MadridLlmAnalyzeResponse,
  MadridWeatherResponse,
  MunichLlmAnalyzeResponse,
  MunichWeatherResponse,
  TorontoLlmAnalyzeResponse,
  TorontoWeatherResponse,
} from './types'
import { useAnchorMetarHistory } from './useAnchorMetarHistory'
import { useChengduWeather } from './useChengduWeather'
import { useWeatherListClocks } from './useWeatherListClocks'
import { useWeatherResource } from './useWeatherResource'

type CityKey = 'munich' | 'madrid' | 'toronto' | 'beijing' | 'chengdu'

const CITY_KEYS: CityKey[] = ['munich', 'madrid', 'toronto', 'beijing', 'chengdu']

export default function WeatherListPage() {
  const { currentDates, currentTimes, madridLocalTime, munichLocalTime, todayUrlDate, torontoLocalTime } =
    useWeatherListClocks()
  const { anchorMetarRowsByCity, anchorMetarDateByCity, loadAnchorMetarHistory } = useAnchorMetarHistory(CITY_KEYS)

  const [showCityList, setShowCityList] = useState(false)
  const [showMunich, setShowMunich] = useState(false)
  const [showMadrid, setShowMadrid] = useState(false)
  const [showToronto, setShowToronto] = useState(false)
  const [showBeijing, setShowBeijing] = useState(false)
  const [showChengdu, setShowChengdu] = useState(false)

  const handleMunichDataPayload = useCallback(() => {
    void loadAnchorMetarHistory('munich')
  }, [loadAnchorMetarHistory])

  const handleMadridDataPayload = useCallback(() => {
    void loadAnchorMetarHistory('madrid')
  }, [loadAnchorMetarHistory])

  const handleTorontoDataPayload = useCallback(() => {
    void loadAnchorMetarHistory('toronto')
  }, [loadAnchorMetarHistory])

  const handleBeijingDataPayload = useCallback(() => {
    void loadAnchorMetarHistory('beijing')
  }, [loadAnchorMetarHistory])

  const munich = useWeatherResource<
    MunichWeatherResponse['data'],
    MunichLlmAnalyzeResponse['data'],
    MunichWeatherResponse,
    MunichLlmAnalyzeResponse
  >({
    dataUrl: '/api/weather/munich',
    llmUrl: '/api/weather/munich/llm-analyze',
    dataErrorMessage: 'Munich weather data fetch failed',
    llmErrorMessage: 'Munich LLM analysis failed',
    onDataPayload: handleMunichDataPayload,
  })

  const madrid = useWeatherResource<
    MadridWeatherResponse['data'],
    MadridLlmAnalyzeResponse['data'],
    MadridWeatherResponse,
    MadridLlmAnalyzeResponse
  >({
    dataUrl: '/api/weather/madrid',
    llmUrl: '/api/weather/madrid/llm-analyze',
    dataErrorMessage: 'Madrid weather data fetch failed',
    llmErrorMessage: 'Madrid LLM analysis failed',
    onDataPayload: handleMadridDataPayload,
  })

  const toronto = useWeatherResource<
    TorontoWeatherResponse['data'],
    TorontoLlmAnalyzeResponse['data'],
    TorontoWeatherResponse,
    TorontoLlmAnalyzeResponse
  >({
    dataUrl: '/api/weather/toronto',
    llmUrl: '/api/weather/toronto/llm-analyze',
    dataErrorMessage: 'Toronto weather data fetch failed',
    llmErrorMessage: 'Toronto LLM analysis failed',
    onDataPayload: handleTorontoDataPayload,
  })

  const beijing = useWeatherResource<
    BeijingWeatherResponse['data'],
    BeijingLlmAnalyzeResponse['data'],
    BeijingWeatherResponse,
    BeijingLlmAnalyzeResponse
  >({
    dataUrl: '/api/weather/beijing',
    llmUrl: '/api/weather/beijing/llm-analyze',
    dataErrorMessage: 'Beijing weather data fetch failed',
    llmErrorMessage: 'Beijing LLM analysis failed',
    onDataPayload: handleBeijingDataPayload,
  })

  const chengdu = useChengduWeather()

  const munichUrl = `https://polymarket.com/event/highest-temperature-in-munich-on-${todayUrlDate}`
  const madridUrl = `https://polymarket.com/event/highest-temperature-in-madrid-on-${todayUrlDate}`
  const torontoUrl = `https://polymarket.com/event/highest-temperature-in-toronto-on-${todayUrlDate}`
  const beijingUrl = `https://polymarket.com/event/highest-temperature-in-beijing-on-${todayUrlDate}`
  const chengduUrl = `https://polymarket.com/event/highest-temperature-in-chengdu-on-${todayUrlDate}`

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

          <MunichWeatherCard
            expanded={showMunich}
            onToggle={() => setShowMunich((value) => !value)}
            href={munichUrl}
            localTime={munichLocalTime}
            loading={munich.loading}
            error={munich.error}
            data={munich.data}
            llmLoading={munich.llmLoading}
            llmError={munich.llmError}
            llmData={munich.llmData}
            onRefresh={() => void munich.load()}
            onRunLlm={() => void munich.runLlmAnalysis()}
            anchorMetarDate={anchorMetarDateByCity.munich}
            anchorMetarRows={anchorMetarRowsByCity.munich || []}
          />

          <MadridWeatherCard
            expanded={showMadrid}
            onToggle={() => setShowMadrid((value) => !value)}
            href={madridUrl}
            localTime={madridLocalTime}
            loading={madrid.loading}
            error={madrid.error}
            data={madrid.data}
            llmLoading={madrid.llmLoading}
            llmError={madrid.llmError}
            llmData={madrid.llmData}
            onRefresh={() => void madrid.load()}
            onRunLlm={() => void madrid.runLlmAnalysis()}
            anchorMetarDate={anchorMetarDateByCity.madrid}
            anchorMetarRows={anchorMetarRowsByCity.madrid || []}
          />

          <TorontoWeatherCard
            expanded={showToronto}
            onToggle={() => setShowToronto((value) => !value)}
            href={torontoUrl}
            localTime={torontoLocalTime}
            loading={toronto.loading}
            error={toronto.error}
            data={toronto.data}
            llmLoading={toronto.llmLoading}
            llmError={toronto.llmError}
            llmData={toronto.llmData}
            onRefresh={() => void toronto.load()}
            onRunLlm={() => void toronto.runLlmAnalysis()}
            anchorMetarDate={anchorMetarDateByCity.toronto}
            anchorMetarRows={anchorMetarRowsByCity.toronto || []}
          />

          <BeijingWeatherCard
            expanded={showBeijing}
            onToggle={() => setShowBeijing((value) => !value)}
            href={beijingUrl}
            loading={beijing.loading}
            error={beijing.error}
            data={beijing.data}
            llmLoading={beijing.llmLoading}
            llmError={beijing.llmError}
            llmData={beijing.llmData}
            onRefresh={() => void beijing.load()}
            onRunLlm={() => void beijing.runLlmAnalysis()}
            anchorMetarDate={anchorMetarDateByCity.beijing}
            anchorMetarRows={anchorMetarRowsByCity.beijing || []}
          />

          <ChengduWeatherCard
            expanded={showChengdu}
            onToggle={() => setShowChengdu((value) => !value)}
            href={chengduUrl}
            loading={chengdu.loading}
            error={chengdu.error}
            data={chengdu.data}
            task={chengdu.task}
            llmLoading={chengdu.llmLoading}
            llmError={chengdu.llmError}
            llmData={chengdu.llmData}
            onRefresh={() => {
              void chengdu.load()
              void loadAnchorMetarHistory('chengdu')
            }}
            onRunLlm={() => {
              void chengdu.runLlmAnalysis()
              void loadAnchorMetarHistory('chengdu')
            }}
            collectionAction={
              <button
                onClick={(event) => {
                  event.stopPropagation()
                  void chengdu.toggleCollection(!(chengdu.task?.enabled === 1))
                }}
                disabled={chengdu.toggleLoading}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  chengdu.task?.enabled === 1
                    ? 'bg-rose-500 text-white hover:bg-rose-600'
                    : 'bg-emerald-500 text-white hover:bg-emerald-600'
                } disabled:opacity-60`}
              >
                {chengdu.toggleLoading ? '处理中...' : chengdu.task?.enabled === 1 ? '关闭预测' : '开启预测'}
              </button>
            }
            anchorMetarDate={anchorMetarDateByCity.chengdu}
            anchorMetarRows={anchorMetarRowsByCity.chengdu || []}
          />
        </div>
      </div>
    </PCLayout>
  )
}
