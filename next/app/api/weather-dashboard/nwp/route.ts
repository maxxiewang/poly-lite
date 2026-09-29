import { NextRequest, NextResponse } from 'next/server'

import { weatherCities } from '@/app/weather/cities'

export const dynamic = 'force-dynamic'

const MODELS = [
  { key: 'ecmwf_ifs', label: 'ECMWF IFS', endpoint: 'https://api.open-meteo.com/v1/ecmwf' },
  { key: 'dwd_icon', label: 'DWD ICON', endpoint: 'https://api.open-meteo.com/v1/dwd-icon' },
  { key: 'gfs_global', label: 'NOAA GFS', endpoint: 'https://api.open-meteo.com/v1/gfs' },
] as const

type ForecastResponse = {
  hourly?: { time?: string[]; temperature_2m?: Array<number | null> }
}

function cityLocalDate(timezone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

export async function GET(request: NextRequest) {
  const cityId = Number(request.nextUrl.searchParams.get('cityId'))
  const city = weatherCities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 404 })

  const date = cityLocalDate(city.timezone)
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1'
  const results = await Promise.allSettled(MODELS.map(async (model) => {
    const params = new URLSearchParams({
      latitude: String(city.latitude),
      longitude: String(city.longitude),
      timezone: city.timezone,
      hourly: 'temperature_2m',
      start_date: date,
      end_date: date,
    })
    const response = await fetch(`${model.endpoint}?${params}`, {
      ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 600 } }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`${model.label}: HTTP ${response.status}`)
    const body = await response.json() as ForecastResponse
    const times = body.hourly?.time
    const temperatures = body.hourly?.temperature_2m
    if (!Array.isArray(times) || !Array.isArray(temperatures) || times.length !== temperatures.length) {
      throw new Error(`${model.label}: 无有效逐小时温度`)
    }
    const points = times.flatMap((time, index) => {
      const temperature = temperatures[index]
      return typeof temperature === 'number' && Number.isFinite(temperature) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time)
        ? [{ time, temperature }]
        : []
    })
    if (!points.length) throw new Error(`${model.label}: 当天没有有效温度点`)
    return {
      key: model.key,
      label: model.label,
      points,
    }
  }))

  const models = results.flatMap((result) => result.status === 'fulfilled' && result.value.points.length ? [result.value] : [])
  const errors = results.flatMap((result, index) => result.status === 'rejected'
    ? [`${MODELS[index].label}: ${result.reason instanceof Error ? result.reason.message : '请求失败'}`]
    : [])
  if (!models.length) return NextResponse.json({ success: false, error: '模型温度暂不可用', errors }, { status: 502 })

  return NextResponse.json({ success: true, cityId, date, timezone: city.timezone, models, errors })
}
