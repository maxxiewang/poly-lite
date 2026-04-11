'use client'

import { useCallback, useEffect, useState } from 'react'

import type { ChengduLlmAnalyzeResponse, ChengduWeatherResponse } from './types'

export function useChengduWeather() {
  const [data, setData] = useState<ChengduWeatherResponse['data'] | null>(null)
  const [task, setTask] = useState<ChengduWeatherResponse['collectionTask'] | null>(null)
  const [loading, setLoading] = useState(true)
  const [toggleLoading, setToggleLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [llmData, setLlmData] = useState<ChengduLlmAnalyzeResponse['data'] | null>(null)
  const [llmLoading, setLlmLoading] = useState(false)
  const [llmError, setLlmError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const response = await fetch('/api/weather/chengdu', { cache: 'no-store' })
      const payload = (await response.json()) as ChengduWeatherResponse
      setTask(payload.collectionTask || null)
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error || 'Chengdu weather data fetch failed')
      }
      setData(payload.data)
    } catch (loadError) {
      console.error('[weatherlist:chengdu] load failed', loadError)
      setError(loadError instanceof Error ? loadError.message : 'Chengdu weather data fetch failed')
    } finally {
      setLoading(false)
    }
  }, [])

  const runLlmAnalysis = useCallback(async () => {
    try {
      setLlmLoading(true)
      setLlmError(null)
      const response = await fetch('/api/weather/chengdu/llm-analyze', {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as ChengduLlmAnalyzeResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || 'Chengdu LLM analysis failed')
      }
      setLlmData(payload.data)
    } catch (analyzeError) {
      console.error('[weatherlist:chengdu:llm] analyze failed', analyzeError)
      setLlmError(analyzeError instanceof Error ? analyzeError.message : 'Chengdu LLM analysis failed')
    } finally {
      setLlmLoading(false)
    }
  }, [])

  const toggleCollection = useCallback(async (enabled: boolean) => {
    try {
      setToggleLoading(true)
      const response = await fetch('/api/weather/chengdu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, intervalMinutes: 15 }),
      })
      const payload = (await response.json()) as {
        success: boolean
        task?: ChengduWeatherResponse['collectionTask']
        error?: string
      }
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || 'Failed to update Chengdu collection task')
      }
      setTask(payload.task || null)
    } catch (toggleError) {
      console.error('[weatherlist:chengdu:toggle] update failed', toggleError)
      setError(toggleError instanceof Error ? toggleError.message : 'Failed to update Chengdu collection task')
    } finally {
      setToggleLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return {
    data,
    task,
    loading,
    toggleLoading,
    error,
    llmData,
    llmLoading,
    llmError,
    load,
    runLlmAnalysis,
    toggleCollection,
  }
}
