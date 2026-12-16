import { parseMetarTemperature } from '../app/weather/metar-temperature'
import type { WatchMarket } from './market-watch'
import { marketDayReports, type DshReport } from './metar'

function settlementStation(raw: string) {
  try {
    const url = new URL(raw.replace(/[.,;)]+$/, ''))
    if (url.protocol !== 'https:') return null
    const host = url.hostname.replace(/^www\./, '')
    if (host === 'weather.gov' && url.pathname === '/wrh/timeseries') return url.searchParams.get('site')?.toUpperCase() ?? null
    if (host === 'wunderground.com' && /^\/(?:history\/daily|weather)\//.test(url.pathname)) {
      return url.pathname.replace(/\/$/, '').split('/').at(-1)?.match(/^[A-Z0-9]{4}$/i)?.[0].toUpperCase() ?? null
    }
  } catch {}
  return null
}

export function weatherConflict(input: {
  market: WatchMarket
  airport: string
  timezone: string
  date: string
  reports: readonly DshReport[]
  now: number
}) {
  const { market, airport, timezone, date, reports, now } = input
  const bucket = market.label.trim().match(/^(?:(-?\d+)\s*(?:°\s*([CF]))?\s*[-–—]\s*)?(-?\d+)\s*°\s*([CF])(?:\s+or\s+below)?$/i)
  const rules = market.description ?? ''
  if (!bucket) return null
  const [, lower, lowerUnit, upperText, unitText] = bucket
  const upper = Number(upperText)
  if ((lower !== undefined && Number(lower) > upper) ||
      (lowerUnit && lowerUnit.toUpperCase() !== unitText.toUpperCase())) return null
  const unit = unitText.toUpperCase()
  const unitName = unit === 'C' ? 'Celsius' : 'Fahrenheit'
  const ruleDate = rules.match(/highest temperature recorded[^.\n]*?in degrees (Celsius|Fahrenheit) on (\d{1,2}) ([A-Z][a-z]{2}) ['’]?(\d{2}|\d{4})\b/i)
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  if (!ruleDate || ruleDate[1].toLowerCase() !== unitName.toLowerCase() || !new RegExp(`whole degrees ${unitName}\\b`, 'i').test(rules)) return null
  const marketDate = [
    ruleDate[4].length === 2 ? '20' + ruleDate[4] : ruleDate[4],
    String(months.indexOf(ruleDate[3].toLowerCase()) + 1).padStart(2, '0'),
    ruleDate[2].padStart(2, '0'),
  ].join('-')
  if (marketDate !== date) return null
  const sources = [...(rules.match(/https:\/\/[^\s<>"]+/g) ?? [])]
  const stations = sources.map(settlementStation).filter(station => station !== null)
  if (!stations.length || stations.some(station => station !== airport) ||
      (market.resolutionSource && settlementStation(market.resolutionSource) !== airport)) return null

  for (const { row, published, observed, raw, type } of marketDayReports(reports, airport, timezone, date, now)) {
    if (now - published > 120 * 60_000 || now - observed.getTime() > 120 * 60_000 || /\bCOR\b/.test(raw)) continue
    const temperature = parseMetarTemperature(raw)
    if (temperature.tempC === null) continue
    const errorC = temperature.tempCSource === 'metar_tenths' ? 0.05 : 0.5
    const convert = (c: number) => unit === 'C' ? c : c * 9 / 5 + 32
    // Require the conservative lower bound to clear the top of the whole-degree bucket.
    if (convert(temperature.tempC - errorC) <= upper + 0.5 + 1e-9) continue
    const source = sources.find(url => settlementStation(url) === airport)!
    return {
      key: observed.toISOString() + '/' + raw,
      detail: `${airport} ${type ?? '常规机场报文'} ${observed.toISOString()}（上游报文时间 ${row.observedAtUtc}），` +
        `${temperature.tempC}°C（${Number(convert(temperature.tempC).toFixed(2))}°${unit}）越过 ${upper}°${unit} 档上界，` +
        `规则来源 ${source}。须核对结算源是否收录该读数。原报文 ${row.rawText}`,
    }
  }
  return null
}
