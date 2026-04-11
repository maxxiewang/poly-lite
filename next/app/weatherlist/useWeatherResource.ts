'use client'

import { useCallback, useEffect, useState } from 'react'

type WeatherPayload<TData> = {
  success: boolean
  data?: TData
  error?: string
  detail?: string
}

type UseWeatherResourceOptions<TData, TLlmData, TPayload extends WeatherPayload<TData>, TLlmPayload extends WeatherPayload<TLlmData>> = {
  dataUrl: string
  llmUrl: string
  dataErrorMessage: string
  llmErrorMessage: string
  onDataPayload?: (payload: TPayload) => void
}

export function useWeatherResource<
  TData,
  TLlmData,
  TPayload extends WeatherPayload<TData>,
  TLlmPayload extends WeatherPayload<TLlmData>,
>({
  dataUrl,
  llmUrl,
  dataErrorMessage,
  llmErrorMessage,
  onDataPayload,
}: UseWeatherResourceOptions<TData, TLlmData, TPayload, TLlmPayload>) {
  const [data, setData] = useState<TData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [llmData, setLlmData] = useState<TLlmData | null>(null)
  const [llmLoading, setLlmLoading] = useState(false)
  const [llmError, setLlmError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const response = await fetch(dataUrl, { cache: 'no-store' })
      const payload = (await response.json()) as TPayload
      onDataPayload?.(payload)
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error || dataErrorMessage)
      }
      setData(payload.data)
    } catch (loadError) {
      console.error(`[weatherlist] load failed for ${dataUrl}`, loadError)
      setError(loadError instanceof Error ? loadError.message : dataErrorMessage)
    } finally {
      setLoading(false)
    }
  }, [dataErrorMessage, dataUrl, onDataPayload])

  const runLlmAnalysis = useCallback(async () => {
    try {
      setLlmLoading(true)
      setLlmError(null)
      const response = await fetch(llmUrl, {
        method: 'POST',
        cache: 'no-store',
      })
      const payload = (await response.json()) as TLlmPayload
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || llmErrorMessage)
      }
      setLlmData(payload.data)
    } catch (analyzeError) {
      console.error(`[weatherlist] llm analyze failed for ${llmUrl}`, analyzeError)
      setLlmError(analyzeError instanceof Error ? analyzeError.message : llmErrorMessage)
    } finally {
      setLlmLoading(false)
    }
  }, [llmErrorMessage, llmUrl])

  useEffect(() => {
    void load()
  }, [load])

  return {
    data,
    loading,
    error,
    llmData,
    llmLoading,
    llmError,
    load,
    runLlmAnalysis,
    setData,
  }
}
