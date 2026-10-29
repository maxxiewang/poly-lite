import { NextRequest, NextResponse } from 'next/server'

import { weatherCities } from '@/app/weather/cities'
import { readQWeatherSnapshots } from './qweather-archive'
import { fetchQWeatherHourly, qweatherAvailability } from './qweather'
import { fetchTomorrowHourly, fetchTomorrowQuarterHourly, tomorrowAvailability } from './tomorrow'
import { readTomorrowSnapshots } from './tomorrow-archive'
import { OPEN_METEO_MODELS, openMeteoForecasts } from './open-meteo'

export const dynamic = 'force-dynamic'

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
  const qweatherConfigured = qweatherAvailability() === 'ready'
  const tomorrowConfigured = tomorrowAvailability() === 'ready'
  const availableModels = OPEN_METEO_MODELS.filter((model) => !('usOnly' in model) || city.country === '美国')
  const [results, qweatherResult, tomorrowResult, tomorrow15mResult] = await Promise.all([Promise.allSettled(availableModels.map((model) => openMeteoForecasts.read(city, date, model.key, forceRefresh))), qweatherConfigured ? fetchQWeatherHourly(city, date, forceRefresh)
    .then((model) => ({ status: 'fulfilled' as const, model }))
    .catch((error: unknown) => ({ status: 'rejected' as const, error }))
    : Promise.resolve({ status: 'unconfigured' as const }), tomorrowConfigured ? fetchTomorrowHourly(city, date, forceRefresh)
    .then((model) => ({ status: 'fulfilled' as const, model }))
    .catch((error: unknown) => ({ status: 'rejected' as const, error }))
    : Promise.resolve({ status: 'unconfigured' as const }), tomorrowConfigured ? fetchTomorrowQuarterHourly(city, date, forceRefresh)
    .then((model) => ({ status: 'fulfilled' as const, model }))
    .catch((error: unknown) => ({ status: 'rejected' as const, error }))
    : Promise.resolve({ status: 'unconfigured' as const })])

  const models: Array<{ key: string; label: string; points: Array<{ time: string; temperature: number; capturedAtLocal?: string }> }> = results.flatMap((result) => result.status === 'fulfilled' && result.value.points.length ? [result.value] : [])
  const now = new Date()
  let qweatherSnapshots: ReturnType<typeof readQWeatherSnapshots> = []
  let tomorrowSnapshots: ReturnType<typeof readTomorrowSnapshots> = []
  let qweatherArchiveError = false
  let tomorrowArchiveError = false
  if ((city.experience.score ?? -1) >= 3) {
    try { qweatherSnapshots = readQWeatherSnapshots(city.id, date, city.timezone, now) }
    catch { qweatherArchiveError = true }
    try { tomorrowSnapshots = readTomorrowSnapshots(city.id, date, city.timezone, now) }
    catch { tomorrowArchiveError = true }
  }
  const qweatherChartPoints = qweatherResult.status === 'fulfilled'
    ? qweatherResult.model.points.filter((point) => {
      const hour = Number(point.time.slice(11, 13))
      return hour >= 6 && hour <= 21 && point.forecastAtUtc > now.toISOString()
    }) : []
  if (qweatherResult.status === 'fulfilled' && qweatherChartPoints.length) {
    models.push({ ...qweatherResult.model, points: qweatherChartPoints })
  }
  if (tomorrowResult.status === 'fulfilled' && tomorrowResult.model.points.length) models.push(tomorrowResult.model)
  if (tomorrow15mResult.status === 'fulfilled' && tomorrow15mResult.model.points.length) models.push(tomorrow15mResult.model)
  const qweatherStatus = qweatherSnapshots.length ? 'available' : qweatherResult.status === 'fulfilled'
    ? qweatherChartPoints.length ? 'available' : 'no_today'
    : qweatherResult.status === 'rejected' ? 'failed' : 'unconfigured'
  const tomorrowStatus = tomorrowSnapshots.length ? 'available' : tomorrowResult.status === 'fulfilled'
    ? tomorrowResult.model.points.length ? 'available' : 'no_today'
    : tomorrowResult.status === 'rejected' ? 'failed' : 'unconfigured'
  const tomorrow15mStatus = tomorrow15mResult.status === 'fulfilled'
    ? tomorrow15mResult.model.points.length ? 'available' : 'no_today'
    : tomorrow15mResult.status === 'rejected' ? 'failed' : 'unconfigured'
  const errors = results.flatMap((result, index) => result.status === 'rejected'
    ? [`${availableModels[index].label}: ${result.reason instanceof Error ? result.reason.message : '请求失败'}`]
    : [])
  if (qweatherArchiveError) errors.push('和风历史走势: 本地归档暂不可用')
  if (tomorrowArchiveError) errors.push('Tomorrow.io 历史走势: 本地归档暂不可用')
  if (qweatherResult.status === 'rejected') {
    const message = qweatherResult.error instanceof Error && /^HTTP \d{3}$/.test(qweatherResult.error.message)
      ? qweatherResult.error.message : '请求失败'
    errors.push(`和风天气: ${message}`)
  }
  if (tomorrowResult.status === 'rejected') {
    const message = tomorrowResult.error instanceof Error && /^HTTP \d{3}$/.test(tomorrowResult.error.message)
      ? tomorrowResult.error.message : '请求失败'
    errors.push(`Tomorrow.io: ${message}`)
  }
  if (tomorrow15mResult.status === 'rejected') {
    const message = tomorrow15mResult.error instanceof Error && /^HTTP \d{3}$/.test(tomorrow15mResult.error.message)
      ? tomorrow15mResult.error.message : '请求失败'
    errors.push(`Tomorrow.io 15 分钟: ${message}`)
  }
  if (!models.length && !qweatherSnapshots.length && !tomorrowSnapshots.length) return NextResponse.json({ success: false, error: '模型温度暂不可用', errors }, { status: 502 })

  return NextResponse.json({ success: true, cityId, date, timezone: city.timezone, models, errors, qweatherStatus, qweatherSnapshots, tomorrowStatus, tomorrowSnapshots, tomorrow15mStatus })
}
