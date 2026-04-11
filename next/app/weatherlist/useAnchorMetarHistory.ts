'use client'

import { useCallback, useEffect, useState } from 'react'

import type { AnchorMetarResponse, AnchorMetarRow } from './types'

export function useAnchorMetarHistory(cityKeys: string[]) {
  const [anchorMetarRowsByCity, setAnchorMetarRowsByCity] = useState<Record<string, AnchorMetarRow[]>>({})
  const [anchorMetarDateByCity, setAnchorMetarDateByCity] = useState<Record<string, string>>({})

  const loadAnchorMetarHistory = useCallback(async (cityKey: string) => {
    try {
      const response = await fetch(`/api/weather/anchor-metar?cityKey=${cityKey}`, { cache: 'no-store' })
      const payload = (await response.json()) as AnchorMetarResponse
      if (!response.ok || !payload.success) {
        throw new Error(payload.error || `Failed to load ${cityKey} anchor METAR history`)
      }

      setAnchorMetarRowsByCity((current) => ({ ...current, [cityKey]: payload.rows || [] }))
      setAnchorMetarDateByCity((current) => ({ ...current, [cityKey]: payload.localDate || '' }))
    } catch (error) {
      console.error(`[weatherlist:${cityKey}:anchor-metar] load failed`, error)
      setAnchorMetarRowsByCity((current) => ({ ...current, [cityKey]: [] }))
      setAnchorMetarDateByCity((current) => ({ ...current, [cityKey]: '' }))
    }
  }, [])

  useEffect(() => {
    cityKeys.forEach((cityKey) => {
      void loadAnchorMetarHistory(cityKey)
    })
  }, [cityKeys, loadAnchorMetarHistory])

  return {
    anchorMetarRowsByCity,
    anchorMetarDateByCity,
    loadAnchorMetarHistory,
  }
}
