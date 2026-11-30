'use client'

import dynamic from 'next/dynamic'
import { Fragment, useEffect, useState } from 'react'
import { cities } from '@/weather-entry/strategy'
import type { WeatherCity } from '../weather/cities'
import { formatMetarTemperature, highestMetarReport, type MetarRow } from '../weather/metar-temperature'
import type { NwpCityOverview } from '../weather/nwp-opinion-types'
import type { TafSummary } from '../weather/taf'
import { localForecastTime } from '../api/weather-dashboard/nwp/forecast-time'

const AirportReportsDialog = dynamic(() => import('../weather/AirportReportsDialog').then(module => module.AirportReportsDialog))
const tafCityIds = cities.map(city => city.id).join(',')
const valueStyle = 'font-mono font-semibold tabular-nums text-foreground'
const linkStyle = 'relative inline-flex min-w-6 items-baseline justify-center underline decoration-border underline-offset-4 hover:text-foreground focus-visible:outline focus-visible:outline-2 before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2 before:content-[""] lg:before:hidden'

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

export function CityWeatherSummary({ city, date, weather, ended, table = false }: {
  city: WeatherCity; date: string; weather: ReturnType<typeof useEntryWeather>; ended: boolean; table?: boolean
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
  const tafMaxima = taf?.status === 'available' ? taf.maxima.filter(maximum =>
    localForecastTime(maximum.atUtc, city.timezone)?.startsWith(date + 'T')) : []
  const sources = [
    { label: '和风', current: forecast?.sources?.qweather.current },
    { label: 'Tomorrow.io', current: forecast?.sources?.tomorrow.current },
  ]
  const sharedCapture = sources[0].current?.peak && sources[1].current?.peak &&
    sources[0].current.capturedAtLocal === sources[1].current.capturedAtLocal ? sources[0].current.capturedAtLocal.slice(11, 16) : null
  const localHour = Number(local?.slice(11, 13))
  const weatherGrid = 'grid auto-rows-[minmax(1.375rem,auto)] grid-cols-[max-content_max-content_minmax(0,1fr)] items-baseline gap-x-1.5 text-xs leading-5 text-muted-foreground lg:gap-x-2'
  const observation = (label: string, row: MetarRow | undefined) => <>
    <span>{label}</span>
    <strong className={valueStyle}>{row ? formatMetarTemperature(row.tempC) : '—'}</strong>
    <span className="font-mono tabular-nums">{row?.observedAtLocal.slice(11, 16)}</span>
  </>
  const observations = <div className={weatherGrid}>
    {observation('最近实测', latest)}
    {observation('当日高点', high)}
    {reports.length > 0 && <>
      <span>METAR 记录</span>
      <button type="button" className={linkStyle + ' justify-self-start ' + valueStyle}
        aria-label={`${city.nameCn} METAR 记录 ${reports.length}`} onClick={() => setReport('metar')}>{reports.length}</button>
    </>}
    {airport?.metarStale && <span className="col-span-3 text-amber-700 dark:text-amber-400">实测旧缓存</span>}
    {(weather.failures.airports || airport?.metarError && !reports.length) &&
      <span className="col-span-3 text-amber-700 dark:text-amber-400">实测更新失败</span>}
  </div>
  const forecasts = ended ? <span className="text-xs leading-5 text-muted-foreground">已结束</span> : <div className={weatherGrid}>
    {tafMaxima.length > 0 ? tafMaxima.map((maximum, index) => <Fragment key={maximum.token}>
      {index === 0 ? <button type="button" className={linkStyle + ' justify-self-start'} onClick={() => setReport('taf')}
        aria-label={`${city.nameCn} TAF 预报最高`}>TAF 最高</button> : <span />}
      <strong className={valueStyle}>{formatMetarTemperature(maximum.tempC)}</strong>
      <span className="font-mono tabular-nums">{localForecastTime(maximum.atUtc, city.timezone)?.slice(11, 16)}</span>
    </Fragment>) : <>
      <span>TAF 最高</span>
      <span className="col-span-2">{taf?.status === 'failed' ? '读取失败' : !taf && !weather.failures.airports ? '读取中' : '暂无预报'}</span>
    </>}
    {tafMaxima.length > 0 && taf?.staleFallback && <span className="col-span-3 text-amber-700 dark:text-amber-400">TAF 旧缓存</span>}
    {sources.map(({ label, current }) => <Fragment key={label}>
      <span>{label}</span>
      {current?.peak ? <>
        <strong className={valueStyle}>{formatMetarTemperature(current.peak.temperatureC)}</strong>
        <span className="font-mono tabular-nums">{current.peak.firstLocal}{current.peak.lastLocal !== current.peak.firstLocal ? '–' + current.peak.lastLocal : ''}</span>
        {!sharedCapture && <span className="col-span-2 col-start-2 text-[11px]">{current.capturedAtLocal.slice(11, 16)} 抓取</span>}
        {localHour >= 6 && localHour <= 20 && now.getTime() - Date.parse(current.capturedAtUtc) > 45 * 60_000 &&
          <span className="col-span-2 col-start-2 text-amber-700 dark:text-amber-400">抓取滞后</span>}
      </> : <span className="col-span-2">{current ? '暂无剩余预报' : forecast?.status === 'available' ? '暂无归档' : weather.failures.nwp || forecast?.status === 'unavailable' ? '归档暂不可读' : '读取中'}</span>}
    </Fragment>)}
    {sharedCapture && <span className="col-span-3 text-[11px]">模型抓取 <span className="font-mono tabular-nums">{sharedCapture}</span></span>}
    {weather.failures.nwp && forecast?.status === 'available' && <span className="col-span-3 text-amber-700 dark:text-amber-400">预报更新失败</span>}
  </div>
  const dialog = report && (report === 'metar' || !ended) &&
    <AirportReportsDialog city={city} metarRows={reports} initialTab={report} onClose={() => setReport(null)} />
  return table ? <>
    <td>{observations}{dialog}</td>
    <td>{forecasts}</td>
  </> : <div className="grid divide-y divide-border-muted min-[360px]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] min-[360px]:divide-x min-[360px]:divide-y-0">
    <div className="min-w-0 pb-1 min-[360px]:pb-0 min-[360px]:pr-2">{observations}{dialog}</div>
    <div className="min-w-0 pt-1 min-[360px]:pl-2 min-[360px]:pt-0">{forecasts}</div>
  </div>
}
