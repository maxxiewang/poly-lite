import { NextRequest, NextResponse } from 'next/server'
import { weatherCities, type WeatherCity } from '@/app/weather/cities'
import { summarizeTaf, type TafReport, type TafSummary } from '@/app/weather/taf'
import { currentTafHigh } from '@/app/weather/taf-high'
import { readTafSnapshots, type TafSnapshot } from './archive'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type AviationTaf = { icaoId?: string; rawTAF?: string; issueTime?: string; validTimeFrom?: number; validTimeTo?: number; mostRecent?: number }

function needsLiveFallback(snapshot: TafSnapshot) {
  return ['pending', 'failed', 'expired'].includes(snapshot.summary.status) || Boolean(snapshot.summary.staleFallback)
}

function localDate(timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

function isoFromSeconds(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1_000).toISOString() : null
}

async function fetchLive(cities: WeatherCity[]) {
  const response = await fetch(`https://aviationweather.gov/api/data/taf?ids=${encodeURIComponent(cities.map((city) => city.airportCode).join(','))}&format=json`, {
    next: { revalidate: 60 }, headers: { 'User-Agent': 'poly-lite-weather-dashboard/1.0' }, signal: AbortSignal.timeout(8_000),
  })
  if (response.status === 204) return [] as AviationTaf[]
  if (!response.ok) throw new Error(`AviationWeather ${response.status}`)
  const payload: unknown = await response.json()
  if (!Array.isArray(payload)) throw new Error('AviationWeather 返回了无效 TAF 数据')
  return payload as AviationTaf[]
}

function reportsForCity(payload: AviationTaf[], city: WeatherCity): TafReport[] {
  return payload.filter((report) => report.icaoId?.toUpperCase() === city.airportCode && report.rawTAF?.trim())
    .sort((left, right) => (right.issueTime || '').localeCompare(left.issueTime || ''))
    .map((report, index) => ({
      id: `${city.airportCode}-${report.issueTime || index}`, rawTaf: report.rawTAF!.trim(),
      issueTimeUtc: report.issueTime || null, validFromUtc: isoFromSeconds(report.validTimeFrom),
      validToUtc: isoFromSeconds(report.validTimeTo), mostRecent: report.mostRecent === 1,
    }))
}

function liveSummary(reports: TafReport[], city: WeatherCity): TafSummary {
  const summary = summarizeTaf(reports)
  if (summary.status !== 'available') return summary
  const high = currentTafHigh(reports.map((report) => ({ rawTAF: report.rawTaf, issueTime: report.issueTimeUtc || undefined, mostRecent: report.mostRecent ? 1 : 0 })), city.timezone, localDate(city.timezone))
  const maxima = high ? summary.maxima.filter((maximum) => maximum.atUtc === high.atUtc && maximum.tempC === high.temperatureC) : []
  return { ...summary, status: maxima.length ? 'available' : 'no_maximum', maxima }
}

export async function GET(request: NextRequest) {
  const requestedCityIds = request.nextUrl.searchParams.get('cityIds')
  if (requestedCityIds) {
    const cityIds = Array.from(new Set(requestedCityIds.split(',').map(Number)))
    if (!cityIds.length || cityIds.length > weatherCities.length || cityIds.some((id) => !Number.isInteger(id) || !weatherCities.some((city) => city.id === id))) {
      return NextResponse.json({ success: false, error: '无效城市列表' }, { status: 400 })
    }
    const cities = cityIds.map((id) => weatherCities.find((city) => city.id === id)!)
    const snapshots = readTafSnapshots(cities.map((city) => city.airportCode))
    const pending = cities.filter((city) => needsLiveFallback(snapshots.get(city.airportCode)!))
    const groups = Array.from({ length: Math.ceil(pending.length / 10) }, (_, index) => pending.slice(index * 10, index * 10 + 10))
    const results = await Promise.allSettled(groups.map(fetchLive))
    const summaries: Record<number, TafSummary> = {}
    groups.forEach((group, index) => group.forEach((city) => {
      const result = results[index]
      summaries[city.id] = result.status === 'fulfilled'
        ? liveSummary(reportsForCity(result.value, city), city)
        : { status: 'failed', maxima: [], issueTimeUtc: null, validFromUtc: null, validToUtc: null, refreshError: '公开 TAF 获取失败' }
    }))
    return NextResponse.json({ success: true, summaries })
  }

  const cityId = Number(request.nextUrl.searchParams.get('cityId'))
  const city = weatherCities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 400 })
  const snapshot = readTafSnapshots([city.airportCode]).get(city.airportCode)!
  if (!needsLiveFallback(snapshot)) return NextResponse.json({ success: true, cityId, airportCode: city.airportCode, reports: snapshot.reports, summary: snapshot.summary, source: 'archive' })
  try {
    const reports = reportsForCity(await fetchLive([city]), city)
    return NextResponse.json({ success: true, cityId, airportCode: city.airportCode, reports, summary: liveSummary(reports, city), source: 'live' })
  } catch (error) {
    if (snapshot.reports.length) return NextResponse.json({ success: true, cityId, airportCode: city.airportCode, reports: snapshot.reports, summary: snapshot.summary, source: 'archive' })
    return NextResponse.json({ success: false, error: 'TAF 后台及公开接口均不可用', detail: error instanceof Error ? error.message : 'Unknown error' }, { status: 503 })
  }
}
