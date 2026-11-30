'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import { cities } from '@/weather-entry/strategy'
import type { WeatherCity } from '../weather/cities'
import { formatMetarTemperature, highestMetarReport, type MetarRow } from '../weather/metar-temperature'
import type { NwpCityOverview } from '../weather/nwp-opinion-types'
import { tafMaximumLocalLabel, type TafSummary } from '../weather/taf'
import { localForecastTime } from '../api/weather-dashboard/nwp/forecast-time'

const AirportReportsDialog = dynamic(() => import('../weather/AirportReportsDialog').then(module => module.AirportReportsDialog))
const tafCityIds = cities.map(city => city.id).join(',')
const valueStyle = 'font-mono font-semibold tabular-nums text-foreground'
const linkStyle = 'inline-flex min-h-11 items-center underline decoration-border underline-offset-4 hover:text-foreground focus-visible:outline focus-visible:outline-2 lg:min-h-6'

type AirportSummary = {
  cityId: number; date: string; metarRows: MetarRow[]; metarError: boolean; metarStale: boolean; taf?: TafSummary
}

export function useEntryWeather() {
  const [airports, setAirports] = useState<Record<number, AirportSummary>>({})
  const [nwp, setNwp] = useState<Record<number, NwpCityOverview>>({})
  const [taf, setTaf] = useState<Record<number, TafSummary>>({})
  const [failures, setFailures] = useState({ airports: false, nwp: false })
  useEffect(() => {
    const controller = new AbortController()
    let busy = false
    async function read<T>(url: string): Promise<T> {
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]) })
      if (!response.ok) throw new Error('weather_summary_unavailable')
      return response.json()
    }
    async function refresh() {
      if (busy || document.hidden) return
      busy = true
      const [airportResult, nwpResult, tafResult] = await Promise.allSettled([
        read<{ cards: AirportSummary[] }>('/api/weather-dashboard?scope=entry&view=airport'),
        read<{ cities: NwpCityOverview[] }>('/api/weather-dashboard/nwp/opinions?overview=1&scope=entry'),
        read<{ summaries: Record<number, TafSummary> }>('/api/weather-dashboard/taf?cityIds=' + tafCityIds),
      ])
      busy = false
      if (controller.signal.aborted) return
      const airportReady = airportResult.status === 'fulfilled' && Array.isArray(airportResult.value.cards)
      const nwpReady = nwpResult.status === 'fulfilled' && Array.isArray(nwpResult.value.cities)
      setFailures({ airports: !airportReady, nwp: !nwpReady })
      if (airportReady) setAirports(Object.fromEntries(airportResult.value.cards.map(card => [card.cityId, card])))
      if (nwpReady) setNwp(Object.fromEntries(nwpResult.value.cities.map(card => [card.cityId, card])))
      setTaf(tafResult.status === 'fulfilled' ? tafResult.value.summaries ?? {} : {})
    }
    void refresh()
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return { airports, nwp, taf, failures }
}

export function CityWeatherSummary({ city, date, weather }: {
  city: WeatherCity; date: string; weather: ReturnType<typeof useEntryWeather>
}) {
  const [report, setReport] = useState<'metar' | 'taf' | null>(null)
  const airport = weather.airports[city.id]?.date === date ? weather.airports[city.id] : undefined
  const forecast = weather.nwp[city.id]?.date === date ? weather.nwp[city.id] : undefined
  const fallbackTaf = airport ? weather.taf[city.id] : undefined
  const taf = fallbackTaf?.status === 'failed' && airport?.taf?.status === 'available'
    ? airport.taf : fallbackTaf ?? airport?.taf
  const reports = airport?.metarRows ?? []
  const latest = reports.find(row => row.tempC !== null)
  const high = highestMetarReport(reports)
  const now = new Date()
  const local = localForecastTime(now.toISOString(), city.timezone)
  const clock = local ? local.slice(5, 10).replace('-', '/') + ' ' + local.slice(11, 16) : '—'
  const tafMaxima = taf?.status === 'available' ? taf.maxima.filter(maximum =>
    localForecastTime(maximum.atUtc, city.timezone)?.startsWith(date + 'T')) : []
  const schedule = city.metarReportMinutes.map(minute => String(minute).padStart(2, '0')).join('/')
  const sources = [
    { label: '和风', current: forecast?.sources?.qweather.current },
    { label: 'Tomorrow.io', current: forecast?.sources?.tomorrow.current },
  ]
  const sharedCapture = sources[0].current?.peak && sources[1].current?.peak &&
    sources[0].current.capturedAtLocal === sources[1].current.capturedAtLocal ? sources[0].current.capturedAtLocal.slice(11, 16) : null
  const localHour = Number(local?.slice(11, 13))
  const observation = (label: string, row: MetarRow | undefined) => <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
    {label} <strong className={valueStyle}>{row ? formatMetarTemperature(row.tempC) : '—'}</strong>
    {row && <span className="font-mono tabular-nums">{row.observedAtLocal.slice(11, 16)}</span>}
  </span>
  return <div className="min-w-0 whitespace-normal text-[12px] leading-5 text-muted-foreground">
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
      <span className="font-mono tabular-nums" title={city.timezone}>{clock}{schedule && <span className="ml-2" title="METAR 标称发布时间的分钟数">报时 {schedule}</span>}</span>
      {observation('最近实测', latest)}
      {observation('当日高点', high)}
      {reports.length > 0 && <button type="button" className={linkStyle} onClick={() => setReport('metar')}>METAR 记录 <strong className={'ml-1 ' + valueStyle}>{reports.length}</strong></button>}
      {airport?.metarStale && <span className="text-amber-700 dark:text-amber-400">实测旧缓存</span>}
      {(weather.failures.airports || airport?.metarError && !reports.length) && <span className="text-amber-700 dark:text-amber-400">实测更新失败</span>}
    </div>
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-t border-border-muted pt-1">
      <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
        {tafMaxima.length > 0
          ? <><button type="button" className={linkStyle} onClick={() => setReport('taf')}>TAF 预报最高</button>
            {tafMaxima.map(maximum => <span key={maximum.token} className="inline-flex items-baseline gap-x-1.5">
              <strong className={valueStyle}>{formatMetarTemperature(maximum.tempC)}</strong>
              <span className="font-mono">{tafMaximumLocalLabel(maximum, city.timezone)}</span>
            </span>)}{taf?.staleFallback && <span className="text-amber-700 dark:text-amber-400">旧缓存</span>}</>
          : <>TAF <span>{taf?.status === 'failed' ? '读取失败' : !taf && !weather.failures.airports ? '读取中' : '暂无高温预报'}</span></>}
      </span>
      {sources.map(({ label, current }) => <span key={label} className="inline-flex flex-wrap items-baseline gap-x-1.5">
        {label} {current?.peak ? <>
          <strong className={valueStyle}>{formatMetarTemperature(current.peak.temperatureC)}</strong>
          <span className="font-mono">{current.peak.firstLocal}{current.peak.lastLocal !== current.peak.firstLocal ? '–' + current.peak.lastLocal : ''}</span>
          {!sharedCapture && <span>（{current.capturedAtLocal.slice(11, 16)} 抓取）</span>}
          {localHour >= 6 && localHour <= 20 && now.getTime() - Date.parse(current.capturedAtUtc) > 45 * 60_000 &&
            <span className="text-amber-700 dark:text-amber-400">抓取滞后</span>}
        </> : <span>{current ? '暂无剩余预报' : forecast?.status === 'available' ? '暂无归档' : weather.failures.nwp || forecast?.status === 'unavailable' ? '归档暂不可读' : '读取中'}</span>}
      </span>)}
      {sharedCapture && <span>{sharedCapture} 抓取</span>}
      {weather.failures.nwp && forecast?.status === 'available' && <span className="text-amber-700 dark:text-amber-400">预报更新失败</span>}
    </div>
    {report && <AirportReportsDialog city={city} metarRows={reports} initialTab={report} onClose={() => setReport(null)} />}
  </div>
}
