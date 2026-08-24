'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  AlertTriangle,
  Brain,
  Calendar,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  EyeOff,
  FileText,
  LineChart,
  Pin,
  Power,
  RefreshCw,
  Search,
  Sun,
  Thermometer,
  Wind,
  X,
  type LucideIcon,
} from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'
import { CurrentPositionsPanel } from '@/components/polymarket/CurrentPositionsPanel'
import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { TafTranslationPopover } from '@/app/focus-weather/components/TafTranslationPopover'
import type { WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'
import { readJsonResponse } from '@/utils/read-json-response'
import { getWeatherModelProductionRouteWindows, hasTrainedWeatherModel } from '@/services/weather-model/trained-stations'

const MetarReportsDialog = dynamic(
  () => import('@/app/focus-weather/components/MetarReportsDialog').then((module) => module.MetarReportsDialog),
  { ssr: false },
)
const WeatherEvidenceDialog = dynamic(
  () => import('@/app/focus-weather/components/WeatherEvidenceDialog').then((module) => module.WeatherEvidenceDialog),
  { ssr: false },
)
const WuForecastHistoryDialog = dynamic(
  () => import('@/app/focus-weather/components/WuForecastHistoryDialog').then((module) => module.WuForecastHistoryDialog),
  { ssr: false },
)

// Temporarily hide only the Remark entry UI. Keep its state, save handler, and API live.
const SHOW_DAILY_REMARK_UI = false

type MetarRow = {
  observed_at_utc: string
  observed_at_local: string
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  raw_text: string
}

type MetarResponse = {
  success: boolean
  rows?: MetarRow[]
  error?: string
  detail?: string
}

type MarketRank = {
  id: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
  noPrice: number | null
  yesAssetId?: string | null
  noAssetId?: string | null
  lastTradePrice?: number | null
  bestAsk?: number | null
  volume: number | null
  liquidity: number | null
  acceptingOrders: boolean
  updatedAt: string | null
}

type MarketCard = {
  city: City
  slug: string
  href: string
  success: boolean
  data?: {
    eventTitle: string
    eventUpdatedAt: string | null
    marketCount: number
    topMarkets: MarketRank[]
    allMarkets?: MarketRank[]
  }
  error?: string
}

type MarketResponse = {
  success: boolean
  dateSlug: string
  cards?: MarketCard[]
  error?: string
  detail?: string
}

type DailyRemark = {
  id: number
  cityId: number | null
  cityKey: string
  date: string
  remark: string
  source: string
  createdAt: string
  updatedAt: string
}

type DailyRemarkResponse = {
  success: boolean
  dailyRemark?: DailyRemark | null
  error?: string
  detail?: string
}

type WuForecastResponse = {
  success: boolean
  forecast?: {
    highF: number | null
    targetLocalDate: string | null
    collectedAtUtc: string | null
  } | null
}

type WuForecastBatchResponse = {
  success: boolean
  forecasts?: Record<string, WuForecastResponse['forecast']>
  error?: string
}

type TafForecastResponse = {
  success: boolean
  forecast?: {
    highC: number | null
    highAtUtc: string | null
    issueTimeUtc: string | null
    validFromUtc: string | null
    validToUtc: string | null
  } | null
}

type TafForecastBatchResponse = {
  success: boolean
  forecasts?: Record<string, TafForecastResponse['forecast']>
  error?: string
}

type WeatherModelInferenceResponse = {
  success: boolean
  configured?: boolean
  rows?: Array<{
    predictedTmaxC: number | null
    fusionPredictionC: number | null
    metarPredictionC: number | null
    triggerAtUtc: string
    predictionRoute: 'taf_metar_fusion' | 'metar' | null
    status: 'pending' | 'succeeded' | 'failed' | 'skipped'
  }>
}

type WeatherModelLatestBatchResponse = {
  success: boolean
  latestByCityId?: Record<string, NonNullable<WeatherModelInferenceResponse['rows']>[number] | null>
}

type FocusCityState = {
  city: City
  loading: boolean
  error: string | null
  dailyRemark: DailyRemark | null
  metarRows: MetarRow[]
  marketCard: MarketCard | null
  wuForecastHighF: number | null
  wuForecastTargetLocalDate: string | null
  wuForecastUpdatedAtUtc: string | null
  tafForecastHighC: number | null
  tafForecastHighAtUtc: string | null
  tafForecastIssueTimeUtc: string | null
  tafForecastValidFromUtc?: string | null
  tafForecastValidToUtc: string | null
  modelForecastTmaxC?: number | null
  modelFusionTmaxC?: number | null
  modelMetarTmaxC?: number | null
  modelForecastTriggeredAtUtc?: string | null
  modelForecastRoute?: 'taf_metar_fusion' | 'metar' | null
  updatedAt: string | null
}

type GeovisObservation = {
  id: number
  cityKey: string
  source: string
  tempC: number | null
  dewpointC: number | null
  spreadC: number | null
  realTempC: number | null
  rhPct: number | null
  pressureHpa: number | null
  windDirDeg: number | null
  windSpeedMps: number | null
  cloudCoverPct: number | null
  precip1hMm: number | null
  visibilityM: number | null
  weatherCode: string | null
  weatherText: string | null
  windDesc: string | null
  windSpeedDesc: string | null
  observedAtLocal: string | null
  observedAtMs: number | null
  createdAt: string
  createdAtMs: number | null
  payloadJson?: string | null
}

type GeovisTaskState = {
  enabled: boolean
  task: {
    collector_key: string
    interval_minutes: number
    last_collected_at?: string | null
    last_status?: string | null
    last_error?: string | null
  } | null
}

type QWeatherHourlyForecast = {
  id: number
  source?: string
  cityKey: string
  requestTimeUtc: string
  updateTimeRaw: string | null
  updateTimeUtc: string | null
  payloadHash?: string | null
  fxTimeRaw: string
  fxTimeUtc: string
  fxTimeLocal: string
  fxTimeMs: number | null
  tempC: number | null
  dewpointC: number | null
  rhPct: number | null
  pressureHpa: number | null
  precipMm: number | null
  popPct: number | null
  cloudPct: number | null
  weatherCode: string | null
  weatherText: string | null
  windDirDeg: number | null
  windDir: string | null
  windScale: string | null
  windSpeedKmh: number | null
  windSpeedMps: number | null
  createdAt: string
}

type QWeatherHourlyForecastBatch = {
  requestTimeUtc: string
  requestTimeMs: number | null
  updateTimeRaw: string | null
  updateTimeUtc: string | null
  payloadHash?: string | null
  rows: QWeatherHourlyForecast[]
}

type QWeatherForecastOverlay = {
  key: string
  label: string
  color: string
  rows: QWeatherHourlyForecast[]
}

type GeovisRange = '2h' | '8h' | 'day'
type FocusRegionKey = 'asia' | 'europe' | 'america'

const PIN_STORAGE_KEY = 'poly-lite:focus-weather:pinned-city-ids'
const HIDDEN_STORAGE_KEY = 'poly-lite:focus-weather:hidden-city-ids'
const HIDDEN_REGION_STORAGE_KEY = 'poly-lite:focus-weather:hidden-region-keys'
const DEFAULT_HIDDEN_GEOVIS_SERIES_KEYS = ['qweather-8', 'qweather-9', 'qweather-10', 'seniverse-8']
const FOCUS_REGION_OPTIONS: Array<{ key: FocusRegionKey; label: string }> = [
  { key: 'asia', label: '亚' },
  { key: 'europe', label: '欧' },
  { key: 'america', label: '美' },
]
const EUROPE_LIKE_CITY_IDS = new Set([13, 14, 15, 16, 17, 42, 44])

const focusCities = cities
// 济南、郑州只紧邻排在深圳之前，其余中国城市维持既有前端顺序。
const CN_FOCUS_CITY_ORDER = [4, 49, 7, 10, 48, 5, 6, 52, 53, 8, 11, 9]
const CN_FOCUS_CITY_IDS = new Set(CN_FOCUS_CITY_ORDER)
const orderedFocusCities = focusCities.flatMap((city) => {
  if (city.id === CN_FOCUS_CITY_ORDER[0]) {
    return CN_FOCUS_CITY_ORDER.flatMap((cityId) => {
      const orderedCity = focusCities.find((candidate) => candidate.id === cityId)
      return orderedCity ? [orderedCity] : []
    })
  }
  return CN_FOCUS_CITY_IDS.has(city.id) ? [] : [city]
})
const FOCUS_CITY_ORDER = new Map(orderedFocusCities.map((city, index) => [city.id, index]))

function getFocusRegion(city: City): FocusRegionKey {
  if (EUROPE_LIKE_CITY_IDS.has(city.id) || city.timezone.startsWith('Europe/')) return 'europe'
  if (city.timezone.startsWith('America/')) return 'america'
  if (city.timezone.startsWith('Asia/')) return 'asia'
  return 'asia'
}

function getFormattedDateForUrl(date = new Date()) {
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  return `${months[date.getMonth()]}-${date.getDate()}-${date.getFullYear()}`
}

function getFormattedDateForCityUrl(city: City, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: city.timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  const month = Number(get('month'))
  const day = Number(get('day'))
  const year = Number(get('year'))
  const months = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ]
  return Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(day) && Number.isInteger(year)
    ? `${months[month - 1]}-${day}-${year}`
    : getFormattedDateForUrl(date)
}

function formatTemp(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(digits)}°C`
}

function formatWuForecastHigh(city: City, highF: number | null) {
  if (typeof highF !== 'number' || !Number.isFinite(highF)) return '--'
  if (city.country === '美国') return `${Math.round(highF)}°F`
  return `${((highF - 32) * 5 / 9).toFixed(1)}°C`
}

function formatTafForecastHigh(city: City, highC: number | null) {
  if (typeof highC !== 'number' || !Number.isFinite(highC)) return '--'
  if (city.country === '美国') return `${Math.round(highC * 9 / 5 + 32)}°F`
  return `${highC.toFixed(0)}°C`
}

function parseTimestampMs(value: string | number | null | undefined) {
  if (value == null) return null
  const ms = typeof value === 'number' ? value * 1000 : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function formatRelativeAge(value: string | number | null | undefined, now = Date.now()) {
  const timestamp = parseTimestampMs(value)
  if (timestamp == null) return '时间未知'
  const ageMinutes = Math.max(0, Math.floor((now - timestamp) / 60_000))
  if (ageMinutes < 1) return '刚刚'
  if (ageMinutes < 60) return `${ageMinutes}分钟前`
  const ageHours = Math.floor(ageMinutes / 60)
  if (ageHours < 24) return `${ageHours}小时前`
  return `${Math.floor(ageHours / 24)}天前`
}

function formatUtcTimestamp(value: string | number | null | undefined) {
  const timestamp = parseTimestampMs(value)
  if (timestamp == null) return '未知'
  return new Date(timestamp).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
}

function getForecastFreshness(
  source: 'wu' | 'taf',
  sourceTime: string | number | null,
  validToUtc?: string | null,
) {
  const now = Date.now()
  const sourceTimestamp = parseTimestampMs(sourceTime)
  const validToTimestamp = parseTimestampMs(validToUtc)
  if (validToTimestamp != null && validToTimestamp < now) {
    return { label: '已过期', className: 'text-rose-600' }
  }
  if (sourceTimestamp == null) {
    return { label: '时间未知', className: 'text-slate-400' }
  }

  const ageHours = Math.max(0, now - sourceTimestamp) / 3_600_000
  const isWarning = source === 'wu' ? ageHours > 1 : ageHours > 3
  const isStale = source === 'wu' ? ageHours > 3 : ageHours > 12
  return {
    label: formatRelativeAge(sourceTime, now),
    className: isStale ? 'text-rose-600' : isWarning ? 'text-amber-600' : 'text-slate-400',
  }
}

function formatPoints(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return String(Math.round(value * 100))
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value)}%`
}

function formatNullableNumber(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  const date = new Date(normalized)
  if (!Number.isNaN(date.getTime())) {
    return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  }
  const match = value.match(/(?:T|\s|^)(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : '--'
}

function parseSqliteDateMs(value: string | null) {
  if (!value) return null
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function getLocalDateForCity(city: City) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: city.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function getLocalTimeForCity(city: City) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: city.timezone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date())
}

function formatReportWindowMinutes(airportCode: string | null | undefined) {
  const normalizedCode = airportCode?.toUpperCase()
  const rule = normalizedCode ? REPORT_WINDOW_BY_ICAO[normalizedCode] : undefined
  if (!rule) return '--'
  return rule.reportMinutes.map((minute) => String(minute).padStart(2, '0')).join('/')
}

// Static production configuration: update the route windows manually whenever a model is promoted.
function getModelRouteSwitchLabel(airportCode: string | null | undefined) {
  const switchWindow = getWeatherModelProductionRouteWindows(airportCode).slice(1)[0]
  if (!switchWindow) return null
  return `${switchWindow.route === 'metar' ? 'M' : 'T+M'} ${String(switchWindow.startHour).padStart(2, '0')}:00`
}

/* Removed Tomorrow.io next-report display mapping.
  if (direction === 'up') return { label: '上涨', Icon: ArrowUp, className: 'border-rose-200 bg-rose-50 text-rose-700' }
  if (direction === 'down') return { label: '下降', Icon: ArrowDown, className: 'border-sky-200 bg-sky-50 text-sky-700' }
  return { label: '持平', Icon: Minus, className: 'border-slate-200 bg-slate-100 text-slate-700' }
*/

function compactMarketLabel(label: string) {
  return label
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function summarizeMetar(rows: MetarRow[]) {
  const latest = rows[0] ?? null
  const highRow = rows.reduce<MetarRow | null>((best, row) => {
    if (typeof row.temp_c !== 'number' || !Number.isFinite(row.temp_c)) return best
    if (!best || typeof best.temp_c !== 'number' || row.temp_c > best.temp_c) return row
    return best
  }, null)
  const previous = rows[1] ?? null
  const delta =
    latest?.temp_c != null && previous?.temp_c != null && Number.isFinite(latest.temp_c - previous.temp_c)
      ? latest.temp_c - previous.temp_c
      : null

  return {
    count: rows.length,
    latest,
    high: highRow?.temp_c ?? null,
    highTime: highRow?.observed_at_local ?? null,
    delta,
  }
}

type MetarWeatherPresentation = {
  label: string
  Icon: LucideIcon
  className: string
}

/**
 * Choose one primary condition from a METAR. Significant weather always wins
 * over cloud cover, so TSRA is rendered as a thunderstorm rather than BKN.
 */
function getMetarWeatherPresentation(rawText: string | null | undefined): MetarWeatherPresentation {
  const raw = String(rawText ?? '').toUpperCase()

  if (/(?:^|\s)(?:[+-]?|VC)TS(?:RA|SN|GR|GS|PL)?(?:\s|=|$)/.test(raw)) {
    return { label: '雷暴', Icon: CloudLightning, className: 'text-violet-600' }
  }
  if (/(?:^|\s)(?:[+-]?)(?:FZRA|GR|GS|PL|IC)(?:\s|=|$)/.test(raw)) {
    return { label: '冰雹/冻雨', Icon: CloudSnow, className: 'text-sky-600' }
  }
  if (/(?:^|\s)(?:[+-]?)(?:SN|SG)(?:\s|=|$)/.test(raw)) {
    return { label: '降雪', Icon: CloudSnow, className: 'text-sky-600' }
  }
  if (/(?:^|\s)(?:[+-]?)(?:SH)?(?:RA|DZ)(?:\s|=|$)/.test(raw)) {
    return { label: /(?:^|\s)\+/.test(raw) ? '强降雨' : '降雨', Icon: CloudRain, className: 'text-blue-600' }
  }
  if (/(?:^|\s)(?:MI|BC|PR|VC)?FG(?:\s|=|$)/.test(raw)) {
    return { label: '雾', Icon: CloudFog, className: 'text-slate-500' }
  }
  if (/(?:^|\s)(?:BR|HZ|FU|VA|DU|SA|SS|DS)(?:\s|=|$)/.test(raw)) {
    return { label: '能见度受限', Icon: Wind, className: 'text-amber-600' }
  }
  if (/(?:^|\s)(?:OVC|VV)\d{3}|(?:^|\s)(?:OVC|VV)(?:\s|=|$)/.test(raw)) {
    return { label: '阴天', Icon: Cloud, className: 'text-slate-600' }
  }
  if (/(?:^|\s)BKN\d{3}(?:\s|=|$)/.test(raw)) {
    return { label: '多云', Icon: Cloud, className: 'text-slate-500' }
  }
  if (/(?:^|\s)SCT\d{3}(?:\s|=|$)/.test(raw)) {
    return { label: '晴间多云', Icon: CloudSun, className: 'text-amber-500' }
  }
  if (/(?:^|\s)FEW\d{3}(?:\s|=|$)/.test(raw)) {
    return { label: '少云', Icon: CloudSun, className: 'text-amber-500' }
  }
  if (/(?:^|\s)(?:CAVOK|SKC|NSC|NCD)(?:\s|=|$)/.test(raw)) {
    return { label: '晴朗', Icon: Sun, className: 'text-amber-500' }
  }

  return { label: '天气未解析', Icon: Cloud, className: 'text-slate-400' }
}

function getZonedDateTimeMs(localDateTime: string, timeZone: string) {
  const match = localDateTime.replace(' ', 'T').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  if (!match) return null

  const [, year, month, day, hour, minute] = match
  const expectedUtcMs = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute))
  let timestamp = expectedUtcMs

  // Intl has no direct "parse in this IANA time zone" API.  Convert the
  // formatted local parts back to UTC and iteratively correct the offset;
  // 07:00 and 19:00 avoid DST's ambiguous hour.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(timestamp))
    const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    const actualLocalAsUtcMs = Date.UTC(
      Number(value.year),
      Number(value.month) - 1,
      Number(value.day),
      Number(value.hour),
      Number(value.minute),
    )
    const corrected = timestamp + expectedUtcMs - actualLocalAsUtcMs
    if (corrected === timestamp) return timestamp
    timestamp = corrected
  }

  return timestamp
}

function getObservationTimestamp(row: GeovisObservation, timeZone = 'Asia/Shanghai') {
  if (row.observedAtMs) return row.observedAtMs
  if (row.observedAtLocal) {
    const localMs = getZonedDateTimeMs(row.observedAtLocal, timeZone)
    if (localMs !== null) return localMs
  }
  return row.createdAtMs ?? 0
}

function getLocalHourFromValue(value: string | null | undefined) {
  if (!value) return null
  const match = value.replace(' ', 'T').match(/T(\d{2}):/)
  if (!match) return null
  const hour = Number(match[1])
  return Number.isFinite(hour) ? hour : null
}

function filterGeovisRowsByDateWindow(rows: GeovisObservation[], localDate: string | null, timeZone: string) {
  const domain = getQWeatherChartDomain(localDate, timeZone)
  return rows.filter((row) => {
    if (localDate) {
      const normalized = (row.observedAtLocal || '').replace(' ', 'T')
      if (normalized) {
        if (!normalized.startsWith(localDate)) return false
        const hour = Number(normalized.slice(11, 13))
        return Number.isFinite(hour) && hour >= 7 && hour <= 19
      }
    }

    const timestamp = getObservationTimestamp(row, timeZone)
    if (timestamp && domain) {
      return isWithinDomain(timestamp, domain)
    }

    const hour = getLocalHourFromValue(row.observedAtLocal)
    return hour !== null && hour >= 7 && hour <= 19
  })
}

function filterHourlyForecastRowsByDate(rows: QWeatherHourlyForecast[], localDate: string | null) {
  if (!localDate) return rows
  return rows.filter((row) => {
    const normalized = row.fxTimeLocal.replace(' ', 'T')
    if (!normalized.startsWith(localDate)) return false
    const hour = Number(normalized.slice(11, 13))
    return Number.isFinite(hour) && hour >= 7 && hour <= 19
  })
}

function filterMetarRowsByDateWindow(rows: MetarRow[], localDate: string | null) {
  return rows.filter((row) => {
    if (localDate) {
      const normalized = row.observed_at_local.replace(' ', 'T')
      if (!normalized.startsWith(localDate)) return false
    }
    const hour = getLocalHourFromValue(row.observed_at_local)
    return hour !== null && hour >= 7 && hour <= 19
  })
}

function getBatchVersionTimeMs(batch: QWeatherHourlyForecastBatch) {
  return parseSqliteDateMs(batch.updateTimeUtc) ?? parseSqliteDateMs(batch.requestTimeUtc) ?? 0
}

function getChinaLocalMinutesFromMs(timestampMs: number) {
  if (!timestampMs) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestampMs))
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? NaN)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? NaN)
  return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : null
}

function pickFirstForecastBatchAtOrAfterHour(batches: QWeatherHourlyForecastBatch[], hour: number) {
  const targetMinutes = hour * 60
  return [...batches]
    .sort((left, right) => getBatchVersionTimeMs(left) - getBatchVersionTimeMs(right))
    .find((batch) => {
      const minutes = getChinaLocalMinutesFromMs(getBatchVersionTimeMs(batch))
      return minutes !== null && minutes >= targetMinutes
    })
}

function buildReferenceForecastOverlays(batches: QWeatherHourlyForecastBatch[], localDate: string | null) {
  if (!localDate) return []
  const latestBatch = [...batches]
    .sort((left, right) => getBatchVersionTimeMs(left) - getBatchVersionTimeMs(right))
    .reverse()
    .find((batch) => filterHourlyForecastRowsByDate(batch.rows, localDate).length >= 2)
  const specs = [
    { key: 'latest', batch: latestBatch, label: '和风24H', color: '#e11d48' },
    { hour: 8, label: '08点版', color: '#eab308' },
    { hour: 9, label: '09点版', color: '#0ea5e9' },
    { hour: 10, label: '10点版', color: '#8b5cf6' },
  ]
  return specs.flatMap((spec) => {
    const batch = 'batch' in spec ? spec.batch : pickFirstForecastBatchAtOrAfterHour(batches, spec.hour)
    const versionKey = batch ? batch.updateTimeUtc || batch.requestTimeUtc : null
    if (!batch || !versionKey) return []
    const rows = filterHourlyForecastRowsByDate(batch.rows, localDate)
    if (rows.length < 2) return []
    return [
      {
        key: 'key' in spec ? `qweather-${spec.key}` : `qweather-${spec.hour}`,
        label: spec.label,
        color: spec.color,
        rows,
      },
    ]
  })
}

function buildSeniverseForecastOverlays(batches: QWeatherHourlyForecastBatch[], localDate: string | null) {
  if (!localDate) return []
  const latestBatch = [...batches]
    .sort((left, right) => getBatchVersionTimeMs(left) - getBatchVersionTimeMs(right))
    .reverse()
    .find((batch) => filterHourlyForecastRowsByDate(batch.rows, localDate).length >= 2)
  const specs = [
    { key: 'latest', batch: latestBatch, label: '心知24H', color: '#7c3aed' },
    { hour: 8, label: '心知08版', color: '#06b6d4' },
  ]
  return specs.flatMap((spec) => {
    const batch = 'batch' in spec ? spec.batch : pickFirstForecastBatchAtOrAfterHour(batches, spec.hour)
    const versionKey = batch ? batch.payloadHash || batch.updateTimeUtc || batch.requestTimeUtc : null
    if (!batch || !versionKey) return []
    const rows = filterHourlyForecastRowsByDate(batch.rows, localDate)
    if (rows.length < 2) return []
    return [
      {
        key: 'key' in spec ? `seniverse-${spec.key}` : `seniverse-${spec.hour}`,
        label: spec.label,
        color: spec.color,
        rows,
      },
    ]
  })
}

function getObservationTimeLabel(row: GeovisObservation, timeZone: string) {
  const timestamp = getObservationTimestamp(row, timeZone)
  if (timestamp) return formatTimestampLabel(timestamp, timeZone)

  const raw = row.observedAtLocal || row.createdAt
  const match = raw.match(/(?:T|\s|^)(\d{2}):(\d{2})(?::(\d{2}))?/)
  return match ? `${match[1]}:${match[2]}` : '--'
}

function getWeatherMarkerLabel(row: GeovisObservation) {
  return row.weatherText || (row.weatherCode ? `code ${row.weatherCode}` : '天气')
}

function getWeatherMarkerSignature(row: GeovisObservation) {
  return [row.weatherText || '', row.weatherCode || '', row.windDesc || '', row.windSpeedDesc || ''].join('|')
}

function getForecastTimestamp(row: QWeatherHourlyForecast) {
  return row.fxTimeMs ?? parseSqliteDateMs(row.fxTimeUtc) ?? 0
}

function getMetarTimestamp(row: MetarRow) {
  return parseSqliteDateMs(row.observed_at_utc) ?? parseSqliteDateMs(row.observed_at_local) ?? 0
}

function getGeovisTickIntervalMs(range: GeovisRange) {
  if (range === '2h') return 15 * 60 * 1000
  if (range === '8h') return 60 * 60 * 1000
  return 2 * 60 * 60 * 1000
}

function alignGeovisTickStart(timestamp: number, range: GeovisRange) {
  const date = new Date(timestamp)
  date.setSeconds(0, 0)

  if (range === '2h') {
    const minute = date.getMinutes()
    date.setMinutes(Math.ceil(minute / 15) * 15, 0, 0)
    return date.getTime()
  }

  date.setMinutes(0, 0, 0)
  if (range === '8h') {
    if (date.getTime() < timestamp) date.setHours(date.getHours() + 1)
    return date.getTime()
  }

  if (date.getHours() % 2 !== 0) {
    date.setHours(date.getHours() + 1)
  }
  if (date.getTime() < timestamp) date.setHours(date.getHours() + 2)
  return date.getTime()
}

function formatTimestampLabel(timestamp: number, timeZone = 'Asia/Shanghai') {
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatOptionalNumber(value: number | null | undefined, suffix: string, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  return `${value.toFixed(digits)}${suffix}`
}

function formatPayloadJson(value: string | null | undefined) {
  if (!value) return '-'
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

function buildTimeTicksFromTimestamps(timestampsInput: number[], range: GeovisRange) {
  const timestamps = timestampsInput.filter((timestamp) => timestamp > 0)
  if (!timestamps.length) return []
  const minTimestamp = Math.min(...timestamps)
  const maxTimestamp = Math.max(...timestamps)
  const interval = getGeovisTickIntervalMs(range)
  const firstTick = alignGeovisTickStart(minTimestamp, range)

  const ticks: number[] = []
  for (let timestamp = firstTick; timestamp <= maxTimestamp; timestamp += interval) {
    ticks.push(timestamp)
  }

  if (ticks.length) return ticks
  return [minTimestamp]
}

function getQWeatherChartDomain(localDate: string | null, timeZone: string) {
  if (!localDate) return null
  const start = getZonedDateTimeMs(`${localDate}T07:00`, timeZone)
  const end = getZonedDateTimeMs(`${localDate}T19:00`, timeZone)
  if (start === null || end === null) return null
  return { start, end }
}

function buildFixedHourlyTicks(domain: { start: number; end: number } | null) {
  if (!domain) return null
  const ticks: number[] = []
  for (let timestamp = domain.start; timestamp <= domain.end; timestamp += 60 * 60 * 1000) {
    ticks.push(timestamp)
  }
  return ticks
}

function isWithinDomain(timestamp: number, domain: { start: number; end: number } | null) {
  if (!domain) return true
  return timestamp >= domain.start && timestamp <= domain.end
}

function GeovisTemperatureChart({
  rows,
  gNowRows,
  forecastRows,
  forecastOverlays,
  metarRows,
  range,
  localDate,
  timeZone,
}: {
  rows: GeovisObservation[]
  gNowRows?: GeovisObservation[]
  forecastRows?: QWeatherHourlyForecast[]
  forecastOverlays?: QWeatherForecastOverlay[]
  metarRows?: MetarRow[]
  range: GeovisRange
  localDate?: string | null
  timeZone: string
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [hoveredForecastIndex, setHoveredForecastIndex] = useState<number | null>(null)
  const [hiddenSeriesKeys, setHiddenSeriesKeys] = useState<string[]>(DEFAULT_HIDDEN_GEOVIS_SERIES_KEYS)
  const width = 1200
  const height = 340
  const padding = { left: 24, right: 58, top: 22, bottom: 58 }
  const isSeriesVisible = (key: string) => !hiddenSeriesKeys.includes(key)
  const toggleSeries = (key: string) => {
    setHiddenSeriesKeys((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]))
  }
  const ordered = [...rows]
    .sort((left, right) => getObservationTimestamp(left, timeZone) - getObservationTimestamp(right, timeZone))
    .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC))
  const orderedGNow = [...(gNowRows ?? [])]
    .sort((left, right) => getObservationTimestamp(left, timeZone) - getObservationTimestamp(right, timeZone))
    .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC))
  const orderedForecast = (forecastRows ?? [])
    .sort((left, right) => getForecastTimestamp(left) - getForecastTimestamp(right))
    .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC) && getForecastTimestamp(row) > 0)
  const orderedForecastOverlays = (forecastOverlays ?? [])
    .map((overlay) => ({
      ...overlay,
      points: overlay.rows
        .sort((left, right) => getForecastTimestamp(left) - getForecastTimestamp(right))
        .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC) && getForecastTimestamp(row) > 0),
    }))
    .filter((overlay) => overlay.points.length >= 2)
  const orderedMetar = (metarRows ?? [])
    .sort((left, right) => getMetarTimestamp(left) - getMetarTimestamp(right))
    .filter((row) => typeof row.temp_c === 'number' && Number.isFinite(row.temp_c) && getMetarTimestamp(row) > 0)
  const fixedDomain = range === 'day' ? getQWeatherChartDomain(localDate ?? null, timeZone) : null
  const visibleOrdered = isSeriesVisible('qweather-now') ? ordered.filter((row) => isWithinDomain(getObservationTimestamp(row, timeZone), fixedDomain)) : []
  const visibleOrderedGNow = isSeriesVisible('geovis-now') ? orderedGNow.filter((row) => isWithinDomain(getObservationTimestamp(row, timeZone), fixedDomain)) : []
  const visibleOrderedForecast = isSeriesVisible('qweather-latest') ? orderedForecast.filter((row) => isWithinDomain(getForecastTimestamp(row), fixedDomain)) : []
  const visibleOrderedForecastOverlays = orderedForecastOverlays
    .filter((overlay) => isSeriesVisible(overlay.key))
    .map((overlay) => ({
      ...overlay,
      points: overlay.points.filter((row) => isWithinDomain(getForecastTimestamp(row), fixedDomain)),
    }))
    .filter((overlay) => overlay.points.length >= 2)
  const visibleOrderedMetar = isSeriesVisible('metar') ? orderedMetar.filter((row) => isWithinDomain(getMetarTimestamp(row), fixedDomain)) : []

  const hasAvailableSeries = ordered.length >= 2 || orderedGNow.length >= 2 || orderedForecast.length >= 2 || orderedForecastOverlays.length > 0 || orderedMetar.length >= 2
  const hasVisibleSeries = visibleOrdered.length >= 2 || visibleOrderedGNow.length >= 2 || visibleOrderedForecast.length >= 2 || visibleOrderedForecastOverlays.length > 0 || visibleOrderedMetar.length >= 2

  if (!hasAvailableSeries) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
        温度可绘制点不足。
      </div>
    )
  }

  const legendItems = [
    { key: 'qweather-now', label: '和风实况', color: '#0f9488', available: ordered.length >= 2 },
    { key: 'geovis-now', label: 'G-NOW', color: '#334155', available: orderedGNow.length >= 2 },
    { key: 'metar', label: 'METAR', color: '#f97316', available: orderedMetar.length >= 2 },
    { key: 'qweather-latest', label: '和风24H', color: '#e11d48', available: orderedForecast.length >= 2 },
    ...orderedForecastOverlays.map((overlay) => ({
      key: overlay.key,
      label: overlay.label,
      color: overlay.color,
      available: overlay.points.length >= 2,
    })),
  ].filter((item) => item.available)

  if (!hasVisibleSeries) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-700">
          {legendItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => toggleSeries(item.key)}
              className="inline-flex items-center gap-1 rounded border border-slate-100 bg-slate-50 px-2 py-1 text-xs text-slate-400 line-through"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              {item.label}
            </button>
          ))}
        </div>
        <div className="mt-3 rounded border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
          已隐藏全部曲线。
        </div>
      </div>
    )
  }

  const values = [
    ...visibleOrdered.map((row) => row.tempC as number),
    ...visibleOrderedGNow.map((row) => row.tempC as number),
    ...visibleOrderedForecast.map((row) => row.tempC as number),
    ...visibleOrderedForecastOverlays.flatMap((overlay) => overlay.points.map((row) => row.tempC as number)),
    ...visibleOrderedMetar.map((row) => row.temp_c as number),
  ]
  const minRaw = Math.min(...values)
  const maxRaw = Math.max(...values)
  const minValue = Math.floor((minRaw - 0.4) * 2) / 2
  const maxValue = Math.ceil((maxRaw + 0.4) * 2) / 2
  const tempRange = Math.max(maxValue - minValue, 1)
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const timestamps = [
      ...visibleOrdered.map((row) => getObservationTimestamp(row, timeZone)),
      ...visibleOrderedGNow.map((row) => getObservationTimestamp(row, timeZone)),
    ...visibleOrderedForecast.map(getForecastTimestamp),
    ...visibleOrderedForecastOverlays.flatMap((overlay) => overlay.points.map(getForecastTimestamp)),
    ...visibleOrderedMetar.map(getMetarTimestamp),
  ]
  const minTimestamp = fixedDomain?.start ?? Math.min(...timestamps)
  const maxTimestamp = fixedDomain?.end ?? Math.max(...timestamps)
  const timeRange = Math.max(maxTimestamp - minTimestamp, 1)
  const xForTimestamp = (timestamp: number) => padding.left + ((timestamp - minTimestamp) / timeRange) * plotWidth
  const yFor = (value: number) => padding.top + plotHeight - ((value - minValue) / tempRange) * plotHeight
  const positions = visibleOrdered.map((row, index) => ({
    row,
    x: xForTimestamp(getObservationTimestamp(row, timeZone)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const gNowPositions = visibleOrderedGNow.map((row) => ({
    row,
    x: xForTimestamp(getObservationTimestamp(row, timeZone)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const forecastPositions = visibleOrderedForecast.map((row) => ({
    row,
    x: xForTimestamp(getForecastTimestamp(row)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const forecastOverlayPositions = visibleOrderedForecastOverlays.map((overlay) => ({
    ...overlay,
    positions: overlay.points.map((row) => ({
      row,
      x: xForTimestamp(getForecastTimestamp(row)),
      y: yFor(row.tempC as number),
      value: row.tempC as number,
    })),
  })).filter((overlay) => overlay.positions.length >= 2)
  const forecastOverlayValueLabels = forecastOverlayPositions.flatMap((overlay, overlayIndex) => {
    const firstPoint = overlay.positions[0]
    const peakValue = Math.max(...overlay.positions.map((point) => point.value))
    const peakPoint = overlay.positions.find((point) => point.value === peakValue)
    const labels = peakPoint
      ? [
          {
            key: `${overlay.key}-peak`,
            color: overlay.color,
            x: peakPoint.x,
            y: Math.max(12, peakPoint.y - 9 - (overlayIndex % 3) * 13),
            value: peakPoint.value,
          },
        ]
      : []
    if ((overlay.key === 'qweather-latest' || overlay.key === 'seniverse-latest') && firstPoint && firstPoint !== peakPoint) {
      labels.push({
        key: `${overlay.key}-first`,
        color: overlay.color,
        x: firstPoint.x,
        y: Math.max(12, firstPoint.y - 9 - ((overlayIndex + 1) % 3) * 13),
        value: firstPoint.value,
      })
    }
    return labels
  })
  const metarPositions = visibleOrderedMetar.map((row) => ({
    row,
    x: xForTimestamp(getMetarTimestamp(row)),
    y: yFor(row.temp_c as number),
    value: row.temp_c as number,
  }))
  const path = positions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const gNowPath = gNowPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const forecastPath = forecastPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const metarPath = metarPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const forecastPeakValue = forecastPositions.length ? Math.max(...forecastPositions.map((point) => point.value)) : null
  const forecastPeakIndex = forecastPeakValue === null ? -1 : forecastPositions.findIndex((point) => point.value === forecastPeakValue)
  const forecastPeakPoint = forecastPeakIndex >= 0 ? forecastPositions[forecastPeakIndex] : null
  const forecastFirstPoint = forecastPositions[0] ?? null
  const minValueIndex = positions.findIndex((point) => point.value === minRaw)
  const maxValueIndex = positions.findIndex((point) => point.value === maxRaw)
  const axisTicks = Array.from({ length: 6 }, (_, index) => minValue + (tempRange / 5) * index)
  const xTickValues = buildFixedHourlyTicks(fixedDomain) ?? buildTimeTicksFromTimestamps(timestamps, range)
  const xTicks = xTickValues.map((timestamp) => ({
    timestamp,
    x: xForTimestamp(timestamp),
  }))
  const weatherMarkers = visibleOrdered.reduce<Array<{ row: GeovisObservation; timestamp: number; x: number; label: string }>>((markers, row) => {
    const signature = getWeatherMarkerSignature(row)
    const previous = markers.at(-1)?.row
    if (previous && getWeatherMarkerSignature(previous) === signature) return markers
    const timestamp = getObservationTimestamp(row, timeZone)
    if (!timestamp || timestamp < minTimestamp || timestamp > maxTimestamp) return markers
    markers.push({
      row,
      timestamp,
      x: xForTimestamp(timestamp),
      label: getWeatherMarkerLabel(row),
    })
    return markers
  }, [])
  const weatherMarkerLayout = weatherMarkers.reduce<Array<{ marker: (typeof weatherMarkers)[number]; x: number; labelWidth: number }>>((items, marker) => {
    const labelWidth = Math.max(28, marker.label.length * 12 + 12)
    const previous = items.at(-1)
    let x = marker.x
    if (previous) {
      const minGap = previous.labelWidth / 2 + labelWidth / 2 + 6
      if (x - previous.x < minGap) {
        x = previous.x + minGap
      }
    }
    x = Math.min(Math.max(x, padding.left + labelWidth / 2), width - padding.right - labelWidth / 2)
    items.push({ marker, x, labelWidth })
    return items
  }, [])
  const hoveredPoint = hoveredIndex === null ? null : positions[hoveredIndex] ?? null
  const hoveredForecastPoint = hoveredForecastIndex === null ? null : forecastPositions[hoveredForecastIndex] ?? null
  const activeTooltipPoint = hoveredForecastPoint ?? hoveredPoint
  const tooltipWidth = 260
  const tooltipHeight = hoveredPoint ? 164 : 118
  const tooltipX = activeTooltipPoint ? Math.min(Math.max(activeTooltipPoint.x + 14, 8), width - tooltipWidth - 8) : 0
  const tooltipY = activeTooltipPoint ? Math.min(Math.max(activeTooltipPoint.y - tooltipHeight / 2, 8), height - padding.bottom - tooltipHeight - 6) : 0

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-700">
          {legendItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => toggleSeries(item.key)}
              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs ${
                isSeriesVisible(item.key)
                  ? 'border-slate-200 bg-white text-slate-800 shadow-sm'
                  : 'border-slate-100 bg-slate-50 text-slate-400 line-through'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              {item.label}
            </button>
          ))}
        </div>
        <div className="font-mono text-slate-500">
          {minValue.toFixed(1)}°C - {maxValue.toFixed(1)}°C
        </div>
      </div>
      <div>
        <div className="w-full">
          <svg viewBox={`0 0 ${width} ${height}`} className="h-[340px] w-full overflow-visible">
            <rect x={padding.left} y={padding.top} width={plotWidth} height={plotHeight} fill="#ffffff" />
            {axisTicks.map((tick) => {
              const y = yFor(tick)
              return (
                <g key={`y-${tick}`}>
                  <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="rgba(125,176,218,0.34)" strokeDasharray="3 4" />
                  <text x={width - padding.right + 12} y={y + 4} className="fill-slate-500 text-[10px]">
                    {tick.toFixed(1)}°C
                  </text>
                </g>
              )
            })}
            {xTicks.map((tick) => (
              <line
                key={`x-grid-${tick.timestamp}`}
                x1={tick.x}
                x2={tick.x}
                y1={padding.top}
                y2={height - padding.bottom}
                stroke="rgba(125,176,218,0.30)"
                strokeDasharray="3 4"
              />
            ))}
            <line x1={padding.left} x2={width - padding.right} y1={height - padding.bottom} y2={height - padding.bottom} stroke="rgba(100,116,139,0.35)" />
            {forecastOverlayPositions.map((overlay) => {
              const overlayPath = overlay.positions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
              return <path key={overlay.key} d={overlayPath} fill="none" stroke={overlay.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="4 5" opacity="0.82" />
            })}
            {forecastOverlayValueLabels.map((peak) => (
              <g key={peak.key}>
                <text
                  x={peak.x}
                  y={peak.y}
                  textAnchor="middle"
                  className="text-[10px] font-semibold"
                  fill="white"
                  stroke="white"
                  strokeWidth="3"
                  paintOrder="stroke"
                >
                  {peak.value.toFixed(1)}
                </text>
                <text
                  x={peak.x}
                  y={peak.y}
                  textAnchor="middle"
                  className="text-[10px] font-semibold"
                  fill={peak.color}
                >
                  {peak.value.toFixed(1)}
                </text>
              </g>
            ))}
            {forecastPath ? <path d={forecastPath} fill="none" stroke="#e11d48" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="6 5" /> : null}
            {forecastFirstPoint && forecastFirstPoint !== forecastPeakPoint ? (
              <text
                x={forecastFirstPoint.x}
                y={Math.max(12, forecastFirstPoint.y - 9)}
                textAnchor="middle"
                className="fill-rose-600 text-[10px] font-semibold"
              >
                {forecastFirstPoint.value.toFixed(1)}
              </text>
            ) : null}
            {forecastPeakPoint ? (
              <text
                x={forecastPeakPoint.x}
                y={Math.max(12, forecastPeakPoint.y - 9)}
                textAnchor="middle"
                className="fill-slate-700 text-[10px] font-semibold"
              >
                {forecastPeakPoint.value.toFixed(1)}
              </text>
            ) : null}
            {metarPath ? <path d={metarPath} fill="none" stroke="#f97316" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.95" /> : null}
            {gNowPath ? <path d={gNowPath} fill="none" stroke="#334155" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="3 4" /> : null}
            {path ? <path d={path} fill="none" stroke="#0f9488" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}
            {gNowPositions.map((point, index) => (
              <circle key={`gnow-${point.row.id}-${index}`} cx={point.x} cy={point.y} r={3} fill="#334155" />
            ))}
            {metarPositions.map((point, index) => (
              <circle key={`metar-${point.row.observed_at_utc}-${index}`} cx={point.x} cy={point.y} r={3} fill="#f97316" />
            ))}
            {forecastPositions.map((point, index) => (
              <g key={`forecast-${point.row.id}`}>
                <rect
                  x={point.x - Math.max(8, plotWidth / Math.max(forecastPositions.length, 1) / 2)}
                  y={padding.top}
                  width={Math.max(16, plotWidth / Math.max(forecastPositions.length, 1))}
                  height={plotHeight}
                  fill="transparent"
                  onMouseEnter={() => {
                    setHoveredForecastIndex(index)
                    setHoveredIndex(null)
                  }}
                  onMouseLeave={() => setHoveredForecastIndex(null)}
                />
                <circle cx={point.x} cy={point.y} r={hoveredForecastIndex === index ? 5 : 3.5} fill="#e11d48" />
              </g>
            ))}
            {positions.map((point, index) => (
              <g key={point.row.id}>
                <rect
                  x={point.x - Math.max(8, plotWidth / Math.max(positions.length, 1) / 2)}
                  y={padding.top}
                  width={Math.max(16, plotWidth / Math.max(positions.length, 1))}
                  height={plotHeight}
                  fill="transparent"
                  onMouseEnter={() => setHoveredIndex(index)}
                  onMouseLeave={() => setHoveredIndex(null)}
                />
                <circle cx={point.x} cy={point.y} r={hoveredIndex === index ? 5 : 3.5} fill="#0f9488" />
                {index === 0 || index === positions.length - 1 || index === minValueIndex || index === maxValueIndex ? (
                  <text x={point.x} y={Math.max(12, point.y - 9)} textAnchor="middle" className="fill-slate-700 text-[10px] font-semibold">
                    {point.value.toFixed(1)}
                  </text>
                ) : null}
              </g>
            ))}
            {xTicks.map((tick) => {
              return (
                <g key={`x-${tick.timestamp}`}>
                  <line x1={tick.x} x2={tick.x} y1={height - padding.bottom + 6} y2={height - padding.bottom + 11} stroke="rgba(148,163,184,0.55)" />
                  <text x={tick.x} y={height - 12} textAnchor="middle" className="fill-slate-500 text-[10px]">
                    {formatTimestampLabel(tick.timestamp, timeZone)}
                  </text>
                </g>
              )
            })}
            {isSeriesVisible('qweather-now')
              ? weatherMarkerLayout.map(({ marker, x, labelWidth }) => {
                  const y = height - 42
                  return (
                    <g key={`weather-marker-${marker.timestamp}`}>
                      <line x1={marker.x} x2={marker.x} y1={height - padding.bottom} y2={y - 13} stroke="rgba(15,148,136,0.28)" strokeDasharray="2 3" />
                      <rect
                        x={x - labelWidth / 2}
                        y={y - 14}
                        width={labelWidth}
                        height={18}
                        rx={5}
                        fill="rgba(240,253,250,0.95)"
                        stroke="rgba(20,184,166,0.36)"
                      />
                      <text x={x} y={y - 1} textAnchor="middle" className="fill-slate-700 text-[10px] font-semibold">
                        {marker.label}
                      </text>
                    </g>
                  )
                })
              : null}
            {activeTooltipPoint ? (
              <g pointerEvents="none">
                <line x1={activeTooltipPoint.x} x2={activeTooltipPoint.x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(71,85,105,0.45)" />
                <line x1={padding.left} x2={width - padding.right} y1={activeTooltipPoint.y} y2={activeTooltipPoint.y} stroke="rgba(71,85,105,0.28)" strokeDasharray="4 4" />
                <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height={tooltipHeight} rx="7" fill="white" stroke="rgba(148,163,184,0.55)" />
                <text x={tooltipX + 12} y={tooltipY + 22} className="fill-slate-500 text-[12px] font-mono">
                  {hoveredForecastPoint ? formatTimestampLabel(getForecastTimestamp(hoveredForecastPoint.row), timeZone) : hoveredPoint ? getObservationTimeLabel(hoveredPoint.row, timeZone) : '--'}
                </text>
                <text x={tooltipX + 12} y={tooltipY + 44} className="fill-slate-950 text-[12px] font-semibold">
                  {hoveredForecastPoint ? '● 和风24H' : '● 和风实况'}
                </text>
                <text x={tooltipX + tooltipWidth - 54} y={tooltipY + 44} className="fill-slate-950 text-[12px] font-bold">
                  {activeTooltipPoint.value.toFixed(1)}°C
                </text>
                <text x={tooltipX + 12} y={tooltipY + 64} className="fill-slate-600 text-[11px]">
                  {hoveredForecastPoint
                    ? [hoveredForecastPoint.row.weatherText, hoveredForecastPoint.row.weatherCode ? `code ${hoveredForecastPoint.row.weatherCode}` : null].filter(Boolean).join(' ') || '天气 -'
                    : hoveredPoint
                      ? [hoveredPoint.row.weatherText, hoveredPoint.row.weatherCode ? `code ${hoveredPoint.row.weatherCode}` : null].filter(Boolean).join(' ') || '天气 -'
                      : '天气 -'}
                </text>
                <text x={tooltipX + 12} y={tooltipY + 82} className="fill-slate-600 text-[11px]">
                  {hoveredForecastPoint
                    ? [hoveredForecastPoint.row.windDir, hoveredForecastPoint.row.windScale].filter(Boolean).join(' ') || '风 -'
                    : hoveredPoint
                      ? [hoveredPoint.row.windDesc, hoveredPoint.row.windSpeedDesc].filter(Boolean).join(' ') || '风 -'
                      : '风 -'}
                </text>
                {hoveredPoint ? (
                  <>
                    <text x={tooltipX + 12} y={tooltipY + 104} className="fill-slate-600 text-[11px]">
                      体感 {formatOptionalNumber(hoveredPoint.row.realTempC, '°C')} · 湿度 {formatOptionalNumber(hoveredPoint.row.rhPct, '%')}
                    </text>
                    <text x={tooltipX + 12} y={tooltipY + 122} className="fill-slate-600 text-[11px]">
                      露点 {formatOptionalNumber(hoveredPoint.row.dewpointC, '°C')} · 温差 {formatOptionalNumber(hoveredPoint.row.spreadC, '°C', 1)}
                    </text>
                    <text x={tooltipX + 12} y={tooltipY + 140} className="fill-slate-600 text-[11px]">
                      降水 {formatOptionalNumber(hoveredPoint.row.precip1hMm, 'mm', 1)} · 云量 {formatOptionalNumber(hoveredPoint.row.cloudCoverPct, '%')}
                    </text>
                    <text x={tooltipX + 12} y={tooltipY + 158} className="fill-slate-600 text-[11px]">
                      能见 {formatOptionalNumber(hoveredPoint.row.visibilityM == null ? null : hoveredPoint.row.visibilityM / 1000, 'km', 1)} · 气压 {formatOptionalNumber(hoveredPoint.row.pressureHpa, 'hPa')}
                    </text>
                  </>
                ) : null}
              </g>
            ) : null}
          </svg>
        </div>
      </div>
    </div>
  )
}

function GeovisObservationChart({
  rows,
  gNowRows,
  forecastRows,
  forecastOverlays,
  metarRows,
  range,
  localDate,
  timeZone,
}: {
  rows: GeovisObservation[]
  gNowRows?: GeovisObservation[]
  forecastRows?: QWeatherHourlyForecast[]
  forecastOverlays?: QWeatherForecastOverlay[]
  metarRows?: MetarRow[]
  range: GeovisRange
  localDate?: string | null
  timeZone: string
}) {
  return (
    <GeovisTemperatureChart
      rows={rows}
      gNowRows={gNowRows}
      forecastRows={range === 'day' ? forecastRows : []}
      forecastOverlays={forecastOverlays}
      metarRows={metarRows}
      range={range}
      localDate={localDate}
      timeZone={timeZone}
    />
  )
}

async function loadCityState(city: City, dateSlug: string): Promise<FocusCityState> {
  const localDate = getLocalDateForCity(city)
  const marketDateSlug = getFormattedDateForCityUrl(city)
  const cityKey = city.airportCode?.trim().toUpperCase() ?? ''
  const [metarResponse, marketResponse, remarkResponse, wuForecastResponse, tafForecastResponse, modelInferenceResponse] = await Promise.all([
    fetch(`/api/weather-analysis/metar?cityId=${city.id}`, { cache: 'no-store' }),
    fetch(`/api/weather-analysis/market-rankings?date=${marketDateSlug}&cityId=${city.id}`, { cache: 'no-store' }),
    SHOW_DAILY_REMARK_UI && cityKey
      ? fetch(`/api/weather-cities/daily-remark?${new URLSearchParams({ cityKey, date: localDate }).toString()}`, { cache: 'no-store' })
      : Promise.resolve(null),
    fetch(`/api/focus-weather/wu-forecast?cityId=${city.id}`, { cache: 'no-store' }),
    fetch(`/api/focus-weather/taf-forecast?cityId=${city.id}`, { cache: 'no-store' }),
    hasTrainedWeatherModel(city.airportCode)
      ? fetch(`/api/weather-analysis/model-inferences?cityId=${city.id}`, { cache: 'no-store' })
      : Promise.resolve(null),
  ])

  const [metarResult, marketResult, remarkResult, wuForecastResult, tafForecastResult, modelInferenceResult] = await Promise.all([
    readJsonResponse<MetarResponse>(metarResponse, 'METAR', { success: false, rows: [] }),
    readJsonResponse<MarketResponse>(marketResponse, 'Polymarket', { success: false, dateSlug, cards: [] }),
    remarkResponse
      ? readJsonResponse<DailyRemarkResponse>(remarkResponse, 'Remark', { success: false, dailyRemark: null })
      : Promise.resolve({ payload: { success: true, dailyRemark: null } as DailyRemarkResponse, error: null }),
    readJsonResponse<WuForecastResponse>(wuForecastResponse, 'WU预报', { success: false, forecast: null }),
    readJsonResponse<TafForecastResponse>(tafForecastResponse, 'TAF预报', { success: false, forecast: null }),
    modelInferenceResponse?.ok
      ? readJsonResponse<WeatherModelInferenceResponse>(modelInferenceResponse, '模型推理', { success: false, rows: [] })
      : Promise.resolve({ payload: null, error: null }),
  ])
  const metarPayload = metarResult.payload
  const marketPayload = marketResult.payload
  const remarkPayload = remarkResult.payload
  const wuForecastPayload = wuForecastResult.payload
  const tafForecastPayload = tafForecastResult.payload
  const modelInferencePayload = modelInferenceResult.payload
  const latestModelInference = modelInferencePayload?.configured
    ? (modelInferencePayload.rows ?? []).find((row) => row.status === 'succeeded' && typeof row.predictedTmaxC === 'number' && Number.isFinite(row.predictedTmaxC)) ?? null
    : null

  const errors: string[] = []
  errors.push(...[
    metarResult.error,
    marketResult.error,
    remarkResult.error,
    wuForecastResult.error,
    tafForecastResult.error,
    modelInferenceResult.error,
  ].filter((error): error is string => Boolean(error)))
  if (!metarResponse.ok || !metarPayload.success) {
    errors.push(metarPayload.detail || metarPayload.error || 'METAR 加载失败')
  }
  if (!marketResponse.ok || !marketPayload.success) {
    errors.push(marketPayload.detail || marketPayload.error || '盘口加载失败')
  }

  const marketCard = marketPayload.cards?.[0] ?? null
  if (marketCard && !marketCard.success) {
    errors.push(marketCard.error || '暂无 Polymarket 事件')
  }
  if (remarkResponse && (!remarkResponse.ok || !remarkPayload.success)) {
    errors.push(remarkPayload.detail || remarkPayload.error || 'Remark 加载失败')
  }

  return {
    city,
    loading: false,
    error: errors.length ? errors.join(' / ') : null,
    dailyRemark: remarkPayload.dailyRemark ?? null,
    metarRows: metarPayload.rows ?? [],
    marketCard,
    wuForecastHighF: wuForecastResponse.ok && wuForecastPayload.success ? wuForecastPayload.forecast?.highF ?? null : null,
    wuForecastTargetLocalDate: wuForecastResponse.ok && wuForecastPayload.success ? wuForecastPayload.forecast?.targetLocalDate ?? null : null,
    wuForecastUpdatedAtUtc: wuForecastResponse.ok && wuForecastPayload.success ? wuForecastPayload.forecast?.collectedAtUtc ?? null : null,
    tafForecastHighC: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.highC ?? null : null,
    tafForecastHighAtUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.highAtUtc ?? null : null,
    tafForecastIssueTimeUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.issueTimeUtc ?? null : null,
    tafForecastValidFromUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.validFromUtc ?? null : null,
    tafForecastValidToUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.validToUtc ?? null : null,
    modelForecastTmaxC: latestModelInference?.predictedTmaxC ?? null,
    modelFusionTmaxC: latestModelInference?.fusionPredictionC ?? null,
    modelMetarTmaxC: latestModelInference?.metarPredictionC ?? null,
    modelForecastTriggeredAtUtc: latestModelInference?.triggerAtUtc ?? null,
    modelForecastRoute: latestModelInference?.predictionRoute ?? null,
    updatedAt: new Date().toISOString(),
  }
}

function LatestMetarPanel({ rows }: { rows: MetarRow[] }) {
  const latestRows = Array.from({ length: 3 }, (_, index) => rows[index] ?? null)

  return (
    <aside className="grid h-full grid-rows-3 divide-y divide-slate-100 border-r border-slate-100 bg-slate-50/70">
      {latestRows.map((metar, index) => {
          const weather = getMetarWeatherPresentation(metar?.raw_text)
          const WeatherIcon = weather.Icon
          return (
            <div key={metar ? `${metar.observed_at_utc}:${metar.raw_text}` : `empty-${index}`} className="flex min-w-0 items-center gap-2 px-5 py-1" title={metar?.raw_text || '暂无对应的 METAR 报文'}>
              <WeatherIcon size={19} strokeWidth={2.1} className={`shrink-0 ${weather.className}`} aria-hidden="true" />
              <div className="min-w-0 leading-tight">
                <div className="font-mono text-xs font-bold tabular-nums text-slate-700">{formatTime(metar?.observed_at_local)}</div>
                <div className="truncate text-[11px] font-semibold text-slate-400">{metar ? weather.label : '暂无 METAR'}</div>
              </div>
              <div className="ml-auto shrink-0 font-mono text-sm font-bold tabular-nums text-slate-900">{formatTemp(metar?.temp_c)}</div>
            </div>
          )
        })}
    </aside>
  )
}

function MarketRow({ market }: { market: MarketRank }) {
  return (
    <div className="grid min-h-[48px] grid-cols-[minmax(96px,1fr)_58px_58px] items-center gap-3 px-6 py-1 sm:px-8">
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold text-slate-950">{compactMarketLabel(market.label)}</div>
      </div>
      <div className="text-right">
        <div className="text-sm font-bold tabular-nums text-emerald-700">{formatPoints(market.yesPrice)}</div>
      </div>
      <div className="text-right">
        <div className="text-sm font-bold tabular-nums text-rose-600">{formatPoints(market.noPrice)}</div>
      </div>
    </div>
  )
}

function FocusWeatherCard({
  state,
  pinned,
  onTogglePin,
  onHide,
  onOpenEvidence,
  onOpenMetarReports,
  onOpenWuHistory,
  onOpenGeovis,
  onRefresh,
  onSaveDailyRemark,
}: {
  state: FocusCityState
  pinned: boolean
  onTogglePin: () => void
  onHide: () => void
  onOpenEvidence: () => void
  onOpenMetarReports: () => void
  onOpenWuHistory: () => void
  onOpenGeovis: () => void
  onRefresh: () => void
  onSaveDailyRemark: (remark: string) => Promise<void>
}) {
  const city = state.city
  const metar = summarizeMetar(state.metarRows)
  const markets = state.marketCard?.data?.topMarkets ?? []
  const eventHref = state.marketCard?.href ?? '#'
  const [remarkEditing, setRemarkEditing] = useState(false)
  const [remarkDraft, setRemarkDraft] = useState(state.dailyRemark?.remark ?? '')
  const [remarkSaving, setRemarkSaving] = useState(false)
  const [remarkError, setRemarkError] = useState<string | null>(null)
  const [localTime, setLocalTime] = useState(() => getLocalTimeForCity(city))
  const modelRouteSwitchLabel = getModelRouteSwitchLabel(city.airportCode)
  const dailyRemarkText = state.dailyRemark?.remark.trim() ?? ''
  const wuForecastHigh = formatWuForecastHigh(city, state.wuForecastHighF)
  const tafForecastHigh = formatTafForecastHigh(city, state.tafForecastHighC)
  const modelForecastHigh = formatTemp(state.modelForecastTmaxC, 1)
  const modelFusionHigh = formatTemp(
    state.modelFusionTmaxC ?? (state.modelForecastRoute === 'taf_metar_fusion' ? state.modelForecastTmaxC : null),
    1,
  )
  const modelMetarHigh = formatTemp(
    state.modelMetarTmaxC ?? (state.modelForecastRoute === 'metar' ? state.modelForecastTmaxC : null),
    1,
  )
  const wuFreshness = getForecastFreshness('wu', state.wuForecastUpdatedAtUtc)
  const tafFreshness = getForecastFreshness('taf', state.tafForecastIssueTimeUtc, state.tafForecastValidToUtc)
  const modelRouteLabel = state.modelForecastRoute === 'metar'
    ? 'M'
    : state.modelForecastRoute === 'taf_metar_fusion' ? 'T+M' : '--'
  const wuForecastTitle = [
    `WU 当前预测：${wuForecastHigh}`,
    `当前版本更新：${formatUtcTimestamp(state.wuForecastUpdatedAtUtc)}`,
    `目标日期：${state.wuForecastTargetLocalDate ?? '未知'}`,
    '更新时间为当前预测版本首次被 Worker 采集的时间',
  ].join('\n')

  useEffect(() => {
    setLocalTime(getLocalTimeForCity(city))
    const timer = window.setInterval(() => setLocalTime(getLocalTimeForCity(city)), 30_000)
    return () => window.clearInterval(timer)
  }, [city])

  useEffect(() => {
    if (!remarkEditing) setRemarkDraft(state.dailyRemark?.remark ?? '')
  }, [remarkEditing, state.dailyRemark?.remark])

  async function saveRemark() {
    setRemarkSaving(true)
    setRemarkError(null)
    try {
      await onSaveDailyRemark(remarkDraft)
      setRemarkEditing(false)
    } catch (error) {
      setRemarkError(error instanceof Error ? error.message : 'Remark 保存失败')
    } finally {
      setRemarkSaving(false)
    }
  }

  return (
    <article className="overflow-hidden rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden">
            <a
              href={eventHref}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 truncate text-base font-bold text-slate-950 hover:text-rose-600"
              title="打开 Polymarket"
            >
              {city.nameCn}
            </a>
            <div className="shrink-0 font-mono text-xs font-bold text-slate-500">{city.airportCode || '--'}</div>
            <div className="shrink-0 font-mono text-xs font-bold tabular-nums text-blue-600">{localTime}</div>
            {modelRouteSwitchLabel ? <div className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-violet-600" title="生产主路切换时间（当地时间）">{modelRouteSwitchLabel}</div> : null}
            <div className="shrink-0 font-mono text-xs font-bold tabular-nums text-slate-400">{formatReportWindowMinutes(city.airportCode)}</div>
            <button
              type="button"
              onClick={onOpenMetarReports}
              className="inline-flex shrink-0 items-baseline gap-1 rounded bg-slate-50 px-1.5 py-1 text-xs transition hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-300"
              title="查看当天 METAR 原报文与中文解读"
              aria-label={`查看${city.nameCn}当天 ${metar.count} 条 METAR`}
            >
              <span className="font-medium text-slate-400">M</span>
              <span className="font-bold tabular-nums text-slate-950">{metar.count}</span>
            </button>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onTogglePin}
            title={pinned ? '取消置顶' : '置顶'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
              pinned ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
            }`}
          >
            <Pin size={14} />
          </button>
          <button
            type="button"
            onClick={onOpenEvidence}
            title="机场实况与模型温度曲线"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <LineChart size={14} />
          </button>
          {city.country === '中国' ? (
            <>
              <button
                type="button"
                onClick={onOpenGeovis}
                title="查看气象研判面板"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              >
                <Brain size={14} />
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={onHide}
            title="隐藏这张卡片"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <EyeOff size={14} />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={state.loading}
            title="刷新这座城市"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw size={14} className={state.loading ? 'animate-spin' : ''} />
          </button>
        </div>
        </div>

        <div className="mt-1.5 flex min-w-0 items-center justify-end gap-2 text-xs">
          <div className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50/80 p-1">
            {state.modelForecastTmaxC != null ? (
              <button
                type="button"
                onClick={onOpenEvidence}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white px-2 shadow-sm ring-1 ring-slate-200 transition hover:bg-violet-50 hover:ring-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-400"
                title={`T+M：${modelFusionHigh}\nM：${modelMetarHigh}\n当前主路：${modelRouteLabel}\n推理触发：${formatUtcTimestamp(state.modelForecastTriggeredAtUtc)}`}
                aria-label={`查看${city.nameCn}自有模型最高温预测`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-violet-500" aria-hidden="true" />
                <span className="text-[11px] font-bold tracking-wide text-slate-700">模型</span>
                {state.modelFusionTmaxC != null || state.modelForecastRoute === 'taf_metar_fusion' ? (
                  <span className={`inline-flex items-baseline gap-1 rounded border-l px-1.5 py-0.5 ${state.modelForecastRoute === 'taf_metar_fusion' ? 'border-violet-300 bg-violet-100 ring-1 ring-violet-300' : 'border-slate-200'}`}>
                    <span className="text-[10px] font-bold text-violet-600">T+M</span>
                    <span className="font-mono text-sm font-bold tabular-nums text-slate-900">{modelFusionHigh}</span>
                  </span>
                ) : (
                  <><span className="font-mono text-sm font-bold tabular-nums text-slate-900">{modelForecastHigh}</span><span className="text-[10px] font-bold text-slate-400">{modelRouteLabel}</span></>
                )}
                {state.modelMetarTmaxC != null || state.modelForecastRoute === 'metar' ? (
                  <span className={`inline-flex items-baseline gap-1 rounded border-l px-1.5 py-0.5 ${state.modelForecastRoute === 'metar' ? 'border-emerald-300 bg-emerald-100 ring-1 ring-emerald-300' : 'border-slate-200'}`}>
                    <span className="text-[10px] font-bold text-emerald-600">M</span>
                    <span className="font-mono text-sm font-bold tabular-nums text-slate-900">{modelMetarHigh}</span>
                  </span>
                ) : null}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onOpenWuHistory}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white px-2 shadow-sm ring-1 ring-slate-200 transition hover:bg-amber-50 hover:ring-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
              title={wuForecastTitle}
              aria-label={`查看${city.nameCn} WU 当日预测走势`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
              <span className="text-[11px] font-bold tracking-wide text-slate-700">WU</span>
              <span className="font-mono text-sm font-bold tabular-nums text-slate-900">{wuForecastHigh}</span>
              <span className={`border-l border-slate-200 pl-1.5 text-[10px] font-semibold ${wuFreshness.className}`}>
                {wuFreshness.label}
              </span>
            </button>
            {state.tafForecastHighC != null && (
              <TafTranslationPopover
                city={city}
                displayHigh={tafForecastHigh}
                freshnessLabel={tafFreshness.label}
                freshnessClassName={tafFreshness.className}
                issueTimeUtc={state.tafForecastIssueTimeUtc}
                validFromUtc={state.tafForecastValidFromUtc ?? null}
                validToUtc={state.tafForecastValidToUtc}
              />
            )}
          </div>
        </div>
      </div>

      {state.error ? (
        <div className="flex items-center gap-2 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
          <AlertTriangle size={14} />
          <span className="truncate">{state.error}</span>
        </div>
      ) : null}

      {SHOW_DAILY_REMARK_UI ? (
        <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-2">
        {remarkEditing ? (
          <div className="space-y-2">
            <textarea
              value={remarkDraft}
              onChange={(event) => setRemarkDraft(event.target.value)}
              rows={3}
              className="block w-full resize-none rounded border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium leading-relaxed text-slate-800 outline-none focus:border-blue-300 focus:ring-2 focus:ring-blue-100"
              placeholder="记录今天这座城市的交易备注、风险点、观察结论..."
            />
            <div className="flex justify-end gap-2">
              {remarkError ? <div className="mr-auto self-center text-xs font-semibold text-rose-600">{remarkError}</div> : null}
              <button
                type="button"
                onClick={() => {
                  setRemarkDraft(state.dailyRemark?.remark ?? '')
                  setRemarkEditing(false)
                }}
                className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void saveRemark()}
                disabled={remarkSaving}
                className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {remarkSaving ? '保存中' : '保存'}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRemarkEditing(true)}
            className="flex w-full items-start gap-2 text-left text-xs"
            title="编辑今日 Remark"
          >
            <FileText size={14} className={dailyRemarkText ? 'mt-0.5 shrink-0 text-blue-600' : 'mt-0.5 shrink-0 text-slate-400'} />
            {dailyRemarkText ? (
              <span className="line-clamp-2 font-medium leading-relaxed text-slate-700">{dailyRemarkText}</span>
            ) : (
              <span className="font-semibold text-slate-400">添加今日 Remark</span>
            )}
          </button>
        )}
        </div>
      ) : null}

      <div>
        {state.loading && !markets.length ? (
          <div className="flex h-20 items-center justify-center text-sm text-slate-500">正在加载...</div>
        ) : null}
        {!state.loading && !markets.length ? (
          <div className="flex h-20 items-center justify-center text-sm text-slate-500">暂无可展示盘口</div>
        ) : null}
        {markets.length ? (
          <div className="grid grid-cols-[210px_minmax(0,1fr)] border-t border-slate-100">
            <LatestMetarPanel rows={state.metarRows} />
            <div className="grid grid-rows-3 divide-y divide-slate-100">
              {markets.slice(0, 3).map((market) => (
                <MarketRow key={market.id} market={market} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </article>
  )
}

export default function FocusWeatherPage() {
  const [cityStates, setCityStates] = useState<Record<number, FocusCityState>>(() =>
    Object.fromEntries(
      focusCities.map((city) => [
        city.id,
        {
          city,
          loading: true,
          error: null,
          dailyRemark: null,
          metarRows: [],
          marketCard: null,
          wuForecastHighF: null,
          wuForecastTargetLocalDate: null,
          wuForecastUpdatedAtUtc: null,
          tafForecastHighC: null,
          tafForecastHighAtUtc: null,
          tafForecastIssueTimeUtc: null,
          tafForecastValidToUtc: null,
          updatedAt: null,
        } satisfies FocusCityState,
      ]),
    ),
  )
  const [pinnedCityIds, setPinnedCityIds] = useState<number[]>([])
  const [hiddenCityIds, setHiddenCityIds] = useState<number[]>([])
  const [hiddenRegionKeys, setHiddenRegionKeys] = useState<FocusRegionKey[]>([])
  const [modelCitiesOnly, setModelCitiesOnly] = useState(false)
  const [tafCitiesOnly, setTafCitiesOnly] = useState(true)
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [metarReports, setMetarReports] = useState<{ city: City; rows: MetarRow[] } | null>(null)
  const [wuHistory, setWuHistory] = useState<{ city: City; targetLocalDate: string | null } | null>(null)
  const [geovisCity, setGeovisCity] = useState<City | null>(null)
  const [geovisRows, setGeovisRows] = useState<GeovisObservation[]>([])
  const [gNowRows, setGNowRows] = useState<GeovisObservation[]>([])
  const [gNowTask, setGNowTask] = useState<GeovisTaskState>({ enabled: false, task: null })
  const [gNowLoading, setGNowLoading] = useState(false)
  const [gNowRawOpen, setGNowRawOpen] = useState(false)
  const [geovisMetarRows, setGeovisMetarRows] = useState<MetarRow[]>([])
  const [geovisHourlyBatches, setGeovisHourlyBatches] = useState<QWeatherHourlyForecastBatch[]>([])
  const [seniverseHourlyBatches, setSeniverseHourlyBatches] = useState<QWeatherHourlyForecastBatch[]>([])
  const [geovisLoading, setGeovisLoading] = useState(false)
  const [geovisError, setGeovisError] = useState<string | null>(null)
  const [geovisDate, setGeovisDate] = useState<string | null>(null)
  const [geovisRange, setGeovisRange] = useState<GeovisRange>('day')
  const [loadingAll, setLoadingAll] = useState(false)
  const [dateSlug, setDateSlug] = useState(() => getFormattedDateForUrl())
  const tafRefreshInFlightRef = useRef(false)
  const modelRefreshInFlightRef = useRef(false)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PIN_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        setPinnedCityIds(parsed.filter((item): item is number => typeof item === 'number' && focusCities.some((city) => city.id === item)))
      }
    } catch {
      setPinnedCityIds([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(pinnedCityIds))
  }, [pinnedCityIds])

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(HIDDEN_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        setHiddenCityIds(parsed.filter((item): item is number => typeof item === 'number' && focusCities.some((city) => city.id === item)))
      }
    } catch {
      setHiddenCityIds([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(hiddenCityIds))
  }, [hiddenCityIds])

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(HIDDEN_REGION_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      const validKeys = new Set(FOCUS_REGION_OPTIONS.map((region) => region.key))
      if (Array.isArray(parsed)) {
        setHiddenRegionKeys(parsed.filter((item): item is FocusRegionKey => typeof item === 'string' && validKeys.has(item as FocusRegionKey)))
      }
    } catch {
      setHiddenRegionKeys([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(HIDDEN_REGION_STORAGE_KEY, JSON.stringify(hiddenRegionKeys))
  }, [hiddenRegionKeys])

  const refreshCity = useCallback(
    async (city: City) => {
      setCityStates((current) => ({
        ...current,
        [city.id]: {
          ...(current[city.id] ?? { city, error: null, dailyRemark: null, metarRows: [], marketCard: null, wuForecastHighF: null, wuForecastTargetLocalDate: null, wuForecastUpdatedAtUtc: null, tafForecastHighC: null, tafForecastHighAtUtc: null, tafForecastIssueTimeUtc: null, tafForecastValidToUtc: null, updatedAt: null }),
          loading: true,
        },
      }))

      try {
        const next = await loadCityState(city, dateSlug)
        setCityStates((current) => {
          const previous = current[city.id]
          return {
            ...current,
            [city.id]: {
              ...next,
            },
          }
        })
      } catch (error) {
        setCityStates((current) => ({
          ...current,
          [city.id]: {
          ...(current[city.id] ?? { city, dailyRemark: null, metarRows: [], marketCard: null, wuForecastHighF: null, wuForecastTargetLocalDate: null, wuForecastUpdatedAtUtc: null, tafForecastHighC: null, tafForecastHighAtUtc: null, tafForecastIssueTimeUtc: null, tafForecastValidToUtc: null, updatedAt: null }),
            city,
            loading: false,
            error: error instanceof Error ? error.message : '加载失败',
          },
        }))
      }
    },
    [dateSlug],
  )

  const refreshAll = useCallback(async () => {
    setLoadingAll(true)
    const nextDateSlug = getFormattedDateForUrl()
    setDateSlug(nextDateSlug)
    setCityStates((current) =>
      Object.fromEntries(
        focusCities.map((city) => [
          city.id,
          {
            ...(current[city.id] ?? { city, error: null, dailyRemark: null, metarRows: [], marketCard: null, wuForecastHighF: null, wuForecastTargetLocalDate: null, wuForecastUpdatedAtUtc: null, tafForecastHighC: null, tafForecastHighAtUtc: null, tafForecastIssueTimeUtc: null, tafForecastValidToUtc: null, updatedAt: null }),
            city,
            loading: true,
          } satisfies FocusCityState,
        ]),
      ),
    )

    const patchCity = (cityId: number, patch: Partial<FocusCityState>) => {
      setCityStates((current) => {
        const previous = current[cityId]
        if (!previous) return current
        return { ...current, [cityId]: { ...previous, ...patch } }
      })
    }
    const appendCityError = (cityId: number, message: string) => {
      setCityStates((current) => {
        const previous = current[cityId]
        if (!previous) return current
        const error = previous.error ? `${previous.error} / ${message}` : message
        return { ...current, [cityId]: { ...previous, error } }
      })
    }
    const allCityIds = focusCities.map((city) => city.id).join(',')
    const trainedCityIds = focusCities
      .filter((city) => hasTrainedWeatherModel(city.airportCode))
      .map((city) => city.id)
      .join(',')

    const tafTask = (async () => {
      const response = await fetch(`/api/focus-weather/taf-forecast?${new URLSearchParams({ cityIds: allCityIds }).toString()}`, { cache: 'no-store' })
      const result = await readJsonResponse<TafForecastBatchResponse>(response, 'TAF批量预报', { success: false, forecasts: {} })
      if (!response.ok || !result.payload.success) throw new Error(result.error || result.payload.error || 'TAF批量加载失败')
      for (const city of focusCities) {
        const forecast = result.payload.forecasts?.[String(city.id)] ?? null
        patchCity(city.id, {
          tafForecastHighC: forecast?.highC ?? null,
          tafForecastHighAtUtc: forecast?.highAtUtc ?? null,
          tafForecastIssueTimeUtc: forecast?.issueTimeUtc ?? null,
          tafForecastValidFromUtc: forecast?.validFromUtc ?? null,
          tafForecastValidToUtc: forecast?.validToUtc ?? null,
        })
      }
    })().catch((error) => {
      const message = error instanceof Error ? error.message : 'TAF批量加载失败'
      focusCities.forEach((city) => appendCityError(city.id, message))
    })

    const wuTask = (async () => {
      const response = await fetch(`/api/focus-weather/wu-forecast?${new URLSearchParams({ cityIds: allCityIds }).toString()}`, { cache: 'no-store' })
      const result = await readJsonResponse<WuForecastBatchResponse>(response, 'WU批量预报', { success: false, forecasts: {} })
      if (!response.ok || !result.payload.success) throw new Error(result.error || result.payload.error || 'WU批量加载失败')
      for (const city of focusCities) {
        const forecast = result.payload.forecasts?.[String(city.id)] ?? null
        patchCity(city.id, {
          wuForecastHighF: forecast?.highF ?? null,
          wuForecastTargetLocalDate: forecast?.targetLocalDate ?? null,
          wuForecastUpdatedAtUtc: forecast?.collectedAtUtc ?? null,
        })
      }
    })().catch((error) => {
      const message = error instanceof Error ? error.message : 'WU批量加载失败'
      focusCities.forEach((city) => appendCityError(city.id, message))
    })

    const modelTask = trainedCityIds ? (async () => {
      const response = await fetch(`/api/weather-analysis/model-inferences?${new URLSearchParams({ cityIds: trainedCityIds }).toString()}`, { cache: 'no-store' })
      const result = await readJsonResponse<WeatherModelLatestBatchResponse>(response, '模型批量推理', { success: false, latestByCityId: {} })
      if (!response.ok || !result.payload.success) throw new Error(result.error || '模型批量加载失败')
      for (const [cityIdText, latest] of Object.entries(result.payload.latestByCityId ?? {})) {
        if (!latest) continue
        patchCity(Number(cityIdText), {
          modelForecastTmaxC: latest.predictedTmaxC,
          modelFusionTmaxC: latest.fusionPredictionC,
          modelMetarTmaxC: latest.metarPredictionC,
          modelForecastTriggeredAtUtc: latest.triggerAtUtc,
          modelForecastRoute: latest.predictionRoute,
        })
      }
    })().catch((error) => {
      const message = error instanceof Error ? error.message : '模型批量加载失败'
      focusCities.filter((city) => hasTrainedWeatherModel(city.airportCode)).forEach((city) => appendCityError(city.id, message))
    }) : Promise.resolve()

    const marketGroups = new Map<string, City[]>()
    for (const city of focusCities) {
      const date = getFormattedDateForCityUrl(city)
      marketGroups.set(date, [...(marketGroups.get(date) ?? []), city])
    }
    const marketTask = Promise.all(Array.from(marketGroups.entries()).map(async ([date, group]) => {
      const cityIds = group.map((city) => city.id).join(',')
      const response = await fetch(`/api/weather-analysis/market-rankings?${new URLSearchParams({ date, cityIds }).toString()}`, { cache: 'no-store' })
      const result = await readJsonResponse<MarketResponse>(response, 'Polymarket批量盘口', { success: false, dateSlug: date, cards: [] })
      if (!response.ok || !result.payload.success) {
        const message = result.error || result.payload.detail || result.payload.error || 'Polymarket批量加载失败'
        group.forEach((city) => appendCityError(city.id, message))
        return
      }
      const cards = new Map((result.payload.cards ?? []).map((card) => [card.city.id, card]))
      for (const city of group) {
        const marketCard = cards.get(city.id) ?? null
        patchCity(city.id, { marketCard })
        if (marketCard && !marketCard.success) appendCityError(city.id, marketCard.error || '暂无 Polymarket 事件')
      }
    }))

    const metarTask = Promise.all(focusCities.map(async (city) => {
      try {
        const response = await fetch(`/api/weather-analysis/metar?cityId=${city.id}`, { cache: 'no-store' })
        const result = await readJsonResponse<MetarResponse>(response, 'METAR', { success: false, rows: [] })
        if (!response.ok || !result.payload.success) throw new Error(result.error || result.payload.detail || result.payload.error || 'METAR加载失败')
        patchCity(city.id, { metarRows: result.payload.rows ?? [] })
      } catch (error) {
        appendCityError(city.id, error instanceof Error ? error.message : 'METAR加载失败')
      }
    }))

    await Promise.allSettled([tafTask, wuTask, modelTask, marketTask, metarTask])
    setCityStates((current) => Object.fromEntries(Object.entries(current).map(([cityId, state]) => [
      cityId,
      { ...state, loading: false, updatedAt: new Date().toISOString() },
    ])))
    setLoadingAll(false)
  }, [])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  const refreshTafForecasts = useCallback(async () => {
    if (tafRefreshInFlightRef.current) return
    tafRefreshInFlightRef.current = true
    try {
      const cityIds = focusCities.map((city) => city.id).join(',')
      const response = await fetch(
        `/api/focus-weather/taf-forecast?${new URLSearchParams({ cityIds, _: String(Date.now()) }).toString()}`,
        { cache: 'no-store' },
      )
      const payload = (await response.json()) as TafForecastBatchResponse
      if (!response.ok || !payload.success) throw new Error(payload.error || 'TAF 自动刷新失败')
      const forecasts = payload.forecasts ?? {}
      setCityStates((current) => {
        let changed = false
        const next = { ...current }
        for (const city of focusCities) {
          const key = String(city.id)
          if (!Object.prototype.hasOwnProperty.call(forecasts, key) || !current[city.id]) continue
          const forecast = forecasts[key] ?? null
          const state = current[city.id]
          if (
            state.tafForecastIssueTimeUtc === (forecast?.issueTimeUtc ?? null)
            && state.tafForecastHighC === (forecast?.highC ?? null)
            && state.tafForecastValidToUtc === (forecast?.validToUtc ?? null)
          ) continue
          next[city.id] = {
            ...state,
            tafForecastHighC: forecast?.highC ?? null,
            tafForecastHighAtUtc: forecast?.highAtUtc ?? null,
            tafForecastIssueTimeUtc: forecast?.issueTimeUtc ?? null,
            tafForecastValidFromUtc: forecast?.validFromUtc ?? null,
            tafForecastValidToUtc: forecast?.validToUtc ?? null,
          }
          changed = true
        }
        return changed ? next : current
      })
    } catch (error) {
      console.warn('[focus-weather] TAF auto refresh failed', error)
    } finally {
      tafRefreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshTafForecasts()
    }
    const timer = window.setInterval(refreshWhenVisible, 60_000)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [refreshTafForecasts])

  const refreshModelForecasts = useCallback(async () => {
    if (modelRefreshInFlightRef.current) return
    modelRefreshInFlightRef.current = true
    try {
      const cityIds = focusCities.filter((city) => hasTrainedWeatherModel(city.airportCode)).map((city) => city.id).join(',')
      const response = await fetch(
        `/api/weather-analysis/model-inferences?${new URLSearchParams({ cityIds, _: String(Date.now()) }).toString()}`,
        { cache: 'no-store' },
      )
      const payload = (await response.json()) as WeatherModelLatestBatchResponse
      if (!response.ok || !payload.success) throw new Error('模型结果自动刷新失败')
      const latestByCityId = payload.latestByCityId ?? {}
      setCityStates((current) => {
        let changed = false
        const next = { ...current }
        for (const [cityIdText, latest] of Object.entries(latestByCityId)) {
          const cityId = Number(cityIdText)
          const state = current[cityId]
          if (!state || !latest) continue
          if (
            state.modelForecastTriggeredAtUtc === latest.triggerAtUtc
            && state.modelForecastRoute === latest.predictionRoute
            && state.modelFusionTmaxC === latest.fusionPredictionC
            && state.modelMetarTmaxC === latest.metarPredictionC
          ) continue
          next[cityId] = {
            ...state,
            modelForecastTmaxC: latest.predictedTmaxC,
            modelFusionTmaxC: latest.fusionPredictionC,
            modelMetarTmaxC: latest.metarPredictionC,
            modelForecastTriggeredAtUtc: latest.triggerAtUtc,
            modelForecastRoute: latest.predictionRoute,
          }
          changed = true
        }
        return changed ? next : current
      })
    } catch (error) {
      console.warn('[focus-weather] model inference auto refresh failed', error)
    } finally {
      modelRefreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshModelForecasts()
    }
    const timer = window.setInterval(refreshWhenVisible, 10_000)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [refreshModelForecasts])

  async function loadGNowState(cityKey: string, localDate: string) {
    const params = new URLSearchParams({
      cityKey,
      date: localDate,
    })
    const response = await fetch(`/api/weather/geovis-task?${params.toString()}`, { cache: 'no-store' })
    const result = await response.json()
    if (!response.ok || !result.success) {
      throw new Error(result.detail || result.error || '获取 G-NOW 状态失败')
    }
    setGNowTask({ enabled: Boolean(result.enabled), task: result.task ?? null })
    setGNowRows((result.rows ?? []) as GeovisObservation[])
  }

  async function toggleGNowTask() {
    if (!geovisCity?.airportCode || !geovisDate) return
    setGNowLoading(true)
    try {
      const response = await fetch('/api/weather/geovis-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityKey: geovisCity.airportCode,
          enabled: !gNowTask.enabled,
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.detail || result.error || '更新 G-NOW 开关失败')
      }
      await loadGNowState(geovisCity.airportCode, geovisDate)
    } catch (error) {
      setGeovisError(error instanceof Error ? error.message : '更新 G-NOW 开关失败')
    } finally {
      setGNowLoading(false)
    }
  }

  function togglePin(cityId: number) {
    setPinnedCityIds((current) => {
      if (current.includes(cityId)) return current.filter((id) => id !== cityId)
      return [cityId, ...current]
    })
  }

  function hideCity(cityId: number) {
    setHiddenCityIds((current) => (current.includes(cityId) ? current : [...current, cityId]))
  }

  async function saveDailyRemark(city: City, remark: string) {
    const localDate = getLocalDateForCity(city)
    const cityKey = city.airportCode?.trim().toUpperCase()
    if (!cityKey) throw new Error('缺少机场四字码，无法保存 Remark')

    const response = await fetch('/api/weather-cities/daily-remark', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ cityKey, date: localDate, remark }),
    })
    const payload = (await response.json()) as DailyRemarkResponse
    if (!response.ok || !payload.success) {
      throw new Error(payload.detail || payload.error || 'Remark 保存失败')
    }
    setCityStates((current) => {
      const state = current[city.id]
      if (!state) return current
      return {
        ...current,
        [city.id]: {
          ...state,
          dailyRemark: payload.dailyRemark ?? null,
        },
      }
    })
  }

  async function openGeovis(city: City) {
    if (!city.airportCode) return
    const localDate = getLocalDateForCity(city)
    setGeovisCity(city)
    setGeovisRows([])
    setGNowRows([])
    setGNowTask({ enabled: false, task: null })
    setGNowRawOpen(false)
    setGeovisMetarRows(cityStates[city.id]?.metarRows ?? [])
    setGeovisHourlyBatches([])
    setSeniverseHourlyBatches([])
    setGeovisError(null)
    setGeovisDate(localDate)
    setGeovisRange('day')
    setGeovisLoading(true)

    try {
      const params = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
        source: 'qweather',
        limit: '500',
      })
      const hourlyParams = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
      })
      const gNowParams = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
      })
      const hourlyPromise = fetch(`/api/weather/hourly-forecasts?${hourlyParams.toString()}`, { cache: 'no-store' })
      const gNowPromise = fetch(`/api/weather/geovis-task?${gNowParams.toString()}`, { cache: 'no-store' })
      const response = await fetch(`/api/weather/observations?${params.toString()}`, { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.detail || result.error || '获取和风观测失败')
      }
      setGeovisRows(result.data as GeovisObservation[])
      setGeovisLoading(false)

      const [hourlySettled, gNowSettled] = await Promise.allSettled([hourlyPromise, gNowPromise])
      try {
        if (hourlySettled.status === 'fulfilled') {
          const hourlyResponse = hourlySettled.value
          const hourlyResult = await hourlyResponse.json()
          if (hourlyResponse.ok && hourlyResult.success) {
            setGeovisHourlyBatches((hourlyResult.batches ?? []) as QWeatherHourlyForecastBatch[])
            setSeniverseHourlyBatches((hourlyResult.seniverseBatches ?? []) as QWeatherHourlyForecastBatch[])
          } else {
            console.warn('[focus-weather] hourly forecasts load failed', hourlyResult.detail || hourlyResult.error)
          }
        } else {
          console.warn('[focus-weather] hourly forecasts request failed', hourlySettled.reason)
        }
      } catch (secondaryError) {
        console.warn('[focus-weather] hourly forecasts parse failed', secondaryError)
      }
      try {
        if (gNowSettled.status === 'fulfilled') {
          const gNowResponse = gNowSettled.value
          const gNowResult = await gNowResponse.json()
          if (gNowResponse.ok && gNowResult.success) {
            setGNowTask({ enabled: Boolean(gNowResult.enabled), task: gNowResult.task ?? null })
            setGNowRows((gNowResult.rows ?? []) as GeovisObservation[])
          } else {
            console.warn('[focus-weather] G-NOW state load failed', gNowResult.detail || gNowResult.error)
          }
        } else {
          console.warn('[focus-weather] G-NOW state request failed', gNowSettled.reason)
        }
      } catch (secondaryError) {
        console.warn('[focus-weather] G-NOW state parse failed', secondaryError)
      }
    } catch (error) {
      setGeovisError(error instanceof Error ? error.message : '获取和风观测失败')
      setGeovisLoading(false)
    }
  }

  const orderedStates = useMemo(() => {
    const pinRank = new Map(pinnedCityIds.map((cityId, index) => [cityId, index]))
    return focusCities
      .map((city) => cityStates[city.id])
      .filter((state): state is FocusCityState => Boolean(state))
      .filter((state) => !hiddenCityIds.includes(state.city.id))
      .filter((state) => !hiddenRegionKeys.includes(getFocusRegion(state.city)))
      .filter((state) => !modelCitiesOnly || hasTrainedWeatherModel(state.city.airportCode))
      .filter((state) => !tafCitiesOnly || state.tafForecastIssueTimeUtc != null)
      .sort((left, right) => {
        const leftPinned = pinRank.has(left.city.id)
        const rightPinned = pinRank.has(right.city.id)
        if (leftPinned && rightPinned) return (pinRank.get(left.city.id) ?? 0) - (pinRank.get(right.city.id) ?? 0)
        if (leftPinned) return -1
        if (rightPinned) return 1
        return (FOCUS_CITY_ORDER.get(left.city.id) ?? 0) - (FOCUS_CITY_ORDER.get(right.city.id) ?? 0)
      })
  }, [cityStates, hiddenCityIds, hiddenRegionKeys, modelCitiesOnly, pinnedCityIds, tafCitiesOnly])

  const evidenceMarketLines = useMemo<WeatherMarketLine[]>(() => {
    if (!evidenceCity) return []
    const marketData = cityStates[evidenceCity.id]?.marketCard?.data
    return (marketData?.allMarkets ?? marketData?.topMarkets ?? []).map((market) => ({
      marketId: market.id,
      eventTitle: marketData?.eventTitle ?? null,
      label: compactMarketLabel(market.label),
      question: market.question,
      yesAssetId: market.yesAssetId,
      noAssetId: market.noAssetId,
      yesPrice: market.yesPrice,
      noPrice: market.noPrice,
      lastTradePrice: market.lastTradePrice,
      yesBestAsk: market.bestAsk,
      volume: market.volume,
      liquidity: market.liquidity,
      acceptingOrders: market.acceptingOrders,
      updatedAt: market.updatedAt,
    }))
  }, [cityStates, evidenceCity])

  const regionCounts = useMemo(() => {
    const counts: Record<FocusRegionKey, number> = { asia: 0, europe: 0, america: 0 }
    for (const city of focusCities) counts[getFocusRegion(city)] += 1
    return counts
  }, [])

  const modelCityCount = useMemo(
    () => focusCities.filter((city) => hasTrainedWeatherModel(city.airportCode)).length,
    [],
  )
  const tafCityCount = useMemo(
    () => focusCities.filter((city) => cityStates[city.id]?.tafForecastIssueTimeUtc != null).length,
    [cityStates],
  )

  function toggleRegion(regionKey: FocusRegionKey) {
    setHiddenRegionKeys((current) => (
      current.includes(regionKey)
        ? current.filter((key) => key !== regionKey)
        : [...current, regionKey]
    ))
  }

  const geovisTimeZone = geovisCity?.timezone ?? 'Asia/Shanghai'
  const visibleGeovisRows = useMemo(
    () => filterGeovisRowsByDateWindow(geovisRows, geovisDate, geovisTimeZone),
    [geovisDate, geovisRows, geovisTimeZone],
  )
  const visibleGNowRows = useMemo(
    () => filterGeovisRowsByDateWindow(gNowRows, geovisDate, geovisTimeZone),
    [gNowRows, geovisDate, geovisTimeZone],
  )
  const visibleGeovisMetarRows = useMemo(() => filterMetarRowsByDateWindow(geovisMetarRows, geovisDate), [geovisDate, geovisMetarRows])
  const geovisForecastOverlays = useMemo(
    () => [
      ...buildReferenceForecastOverlays(geovisHourlyBatches, geovisDate),
      ...buildSeniverseForecastOverlays(seniverseHourlyBatches, geovisDate),
    ],
    [geovisDate, geovisHourlyBatches, seniverseHourlyBatches],
  )

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-64px)] bg-slate-100">
        <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 lg:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Thermometer className="text-rose-600" size={22} />
                <h1 className="text-xl font-semibold text-slate-950">focus-weather</h1>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1 shadow-sm">
                {FOCUS_REGION_OPTIONS.map((region) => {
                  const hidden = hiddenRegionKeys.includes(region.key)
                  return (
                    <button
                      key={region.key}
                      type="button"
                      onClick={() => toggleRegion(region.key)}
                      className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-bold transition ${
                        hidden
                          ? 'bg-slate-100 text-slate-400 line-through hover:text-slate-600'
                          : 'bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-950'
                      }`}
                      title={hidden ? `显示${region.label}洲/区域城市` : `隐藏${region.label}洲/区域城市`}
                    >
                      <span>{region.label}</span>
                      <span className="font-mono text-[11px] text-slate-400">{regionCounts[region.key]}</span>
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !modelCitiesOnly
                  setModelCitiesOnly(next)
                  if (next) setTafCitiesOnly(false)
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium shadow-sm transition ${
                  modelCitiesOnly
                    ? 'border-violet-300 bg-violet-50 text-violet-700 hover:bg-violet-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title={modelCitiesOnly ? '恢复展示全部城市' : '仅展示已配置训练模型的城市'}
                aria-pressed={modelCitiesOnly}
              >
                <Brain size={16} />
                模型城市
                <span className={modelCitiesOnly ? 'font-mono text-xs text-violet-500' : 'font-mono text-xs text-slate-400'}>{modelCityCount}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !tafCitiesOnly
                  setTafCitiesOnly(next)
                  if (next) setModelCitiesOnly(false)
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium shadow-sm transition ${
                  tafCitiesOnly
                    ? 'border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title={tafCitiesOnly ? '恢复展示全部城市' : '仅展示已有TAF报文的城市'}
                aria-pressed={tafCitiesOnly}
              >
                <CloudSun size={16} />
                TAF城市
                <span className={tafCitiesOnly ? 'font-mono text-xs text-sky-500' : 'font-mono text-xs text-slate-400'}>{tafCityCount}</span>
              </button>
              {hiddenCityIds.length || hiddenRegionKeys.length || modelCitiesOnly || tafCitiesOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    setHiddenCityIds([])
                    setHiddenRegionKeys([])
                    setModelCitiesOnly(false)
                    setTafCitiesOnly(false)
                  }}
                  className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
                >
                  全部展示
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void refreshAll()}
                disabled={loadingAll}
                className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw size={16} className={loadingAll ? 'animate-spin' : ''} />
                刷新全部
              </button>
            </div>
          </div>

          <CurrentPositionsPanel />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {orderedStates.map((state) => (
              <FocusWeatherCard
                key={state.city.id}
                state={state}
                pinned={pinnedCityIds.includes(state.city.id)}
                onTogglePin={() => togglePin(state.city.id)}
                onHide={() => hideCity(state.city.id)}
                onOpenEvidence={() => setEvidenceCity(state.city)}
                onOpenMetarReports={() => setMetarReports({ city: state.city, rows: state.metarRows })}
                onOpenWuHistory={() => setWuHistory({ city: state.city, targetLocalDate: state.wuForecastTargetLocalDate })}
                onOpenGeovis={() => void openGeovis(state.city)}
                onRefresh={() => void refreshCity(state.city)}
                onSaveDailyRemark={(remark) => saveDailyRemark(state.city, remark)}
              />
            ))}
          </div>
        </div>
      </div>

      {evidenceCity ? <WeatherEvidenceDialog city={evidenceCity} marketLines={evidenceMarketLines} onClose={() => setEvidenceCity(null)} /> : null}
      {metarReports ? <MetarReportsDialog
        city={metarReports.city}
        rows={metarReports.rows}
        onClose={() => setMetarReports(null)}
      /> : null}
      {wuHistory ? <WuForecastHistoryDialog
        key={`${wuHistory.city.id}:${wuHistory.targetLocalDate ?? 'latest'}`}
        city={wuHistory.city}
        targetLocalDate={wuHistory.targetLocalDate}
        onClose={() => setWuHistory(null)}
      /> : null}
      {geovisCity ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 px-4 py-6 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-semibold text-slate-500">
                <Brain size={15} className="shrink-0 text-slate-900" />
                <span className="text-base font-bold text-slate-950">气象研判面板</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5 font-mono">{geovisCity.nameCn} · {geovisCity.airportCode || '--'} · {geovisDate || '-'}</span>
                <span className="text-slate-300">|</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5 font-mono">07:00-19:00</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">和风 {visibleGeovisRows.length}/{geovisRows.length}</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">G-NOW {visibleGNowRows.length}/{gNowRows.length}</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">METAR {visibleGeovisMetarRows.length}</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">24h版本 {geovisForecastOverlays.length}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void toggleGNowTask()}
                  disabled={gNowLoading}
                  className={`inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-xs font-semibold ${
                    gNowTask.enabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  } disabled:cursor-not-allowed disabled:opacity-60`}
                  title={gNowTask.enabled ? '关闭 G-NOW 手动采集' : '开启 G-NOW 手动采集'}
                >
                  <Power size={14} className={gNowLoading ? 'animate-pulse' : ''} />
                  {gNowTask.enabled ? 'G-NOW 开' : 'G-NOW 关'}
                </button>
                <button
                  type="button"
                  onClick={() => setGNowRawOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  title="查看 G-NOW 原报文"
                >
                  <FileText size={14} />
                  原报文
                </button>
                <button
                  type="button"
                  onClick={() => setGeovisCity(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                  title="关闭"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="max-h-[calc(92vh-73px)] overflow-auto p-3">
              {geovisLoading ? (
                <div className="flex items-center justify-center py-12 text-sm text-slate-600">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-rose-600" />
                  加载观测数据...
                </div>
              ) : geovisError ? (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{geovisError}</span>
                </div>
              ) : visibleGeovisRows.length || visibleGNowRows.length || visibleGeovisMetarRows.length || geovisForecastOverlays.length ? (
                <>
                  <GeovisObservationChart
                    rows={visibleGeovisRows}
                    gNowRows={visibleGNowRows}
                    forecastOverlays={geovisForecastOverlays}
                    metarRows={visibleGeovisMetarRows}
                    range={geovisRange}
                    localDate={geovisDate}
                    timeZone={geovisTimeZone}
                  />
                </>
              ) : (
                <div className="py-12 text-center text-sm text-slate-500">当前范围暂无气象研判数据</div>
              )}
            </div>
            {gNowRawOpen ? (
              <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/30 px-4 py-6">
                <div className="max-h-[86vh] w-full max-w-5xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-950">
                        <FileText size={16} />
                        G-NOW 原报文
                      </div>
                      <div className="mt-1 text-xs font-mono text-slate-500">
                        {geovisCity.nameCn} · {geovisCity.airportCode || '--'} · {geovisDate || '-'} · {visibleGNowRows.length} 条
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGNowRawOpen(false)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                      title="关闭"
                    >
                      <X size={17} />
                    </button>
                  </div>
                  <div className="max-h-[calc(86vh-65px)] overflow-auto p-3">
                    {visibleGNowRows.length ? (
                      <div className="overflow-hidden rounded-lg border border-slate-200">
                        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500">
                            <tr>
                              <th className="px-3 py-2 font-semibold">时间</th>
                              <th className="px-3 py-2 font-semibold">温度</th>
                              <th className="px-3 py-2 font-semibold">湿度</th>
                              <th className="px-3 py-2 font-semibold">气压</th>
                              <th className="px-3 py-2 font-semibold">天气</th>
                              <th className="px-3 py-2 font-semibold">风</th>
                              <th className="px-3 py-2 text-right font-semibold">原文</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {visibleGNowRows.map((row) => (
                              <Fragment key={row.id}>
                                <tr className="align-top hover:bg-slate-50">
                                  <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-950">{formatTime(row.observedAtLocal)}</td>
                                  <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-900">{formatTemp(row.tempC)}</td>
                                  <td className="whitespace-nowrap px-3 py-2 text-slate-700">{formatOptionalNumber(row.rhPct, '%')}</td>
                                  <td className="whitespace-nowrap px-3 py-2 text-slate-700">{formatOptionalNumber(row.pressureHpa, 'hPa')}</td>
                                  <td className="px-3 py-2 text-slate-700">
                                    {[row.weatherText, row.weatherCode ? `code ${row.weatherCode}` : null].filter(Boolean).join(' ') || '-'}
                                  </td>
                                  <td className="px-3 py-2 text-slate-700">
                                    {[row.windDesc, row.windSpeedDesc].filter(Boolean).join(' ') || '-'}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <a href={`#gnow-raw-${row.id}`} className="font-semibold text-slate-500 hover:text-slate-900">
                                      查看
                                    </a>
                                  </td>
                                </tr>
                                <tr id={`gnow-raw-${row.id}`} className="bg-slate-50/70">
                                  <td colSpan={7} className="px-3 py-2">
                                    <details>
                                      <summary className="cursor-pointer select-none text-xs font-semibold text-slate-500 hover:text-slate-800">
                                        {formatTime(row.observedAtLocal)} 原始 JSON
                                      </summary>
                                      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded border border-slate-200 bg-white p-2 text-[11px] leading-relaxed text-slate-700">
                                        {formatPayloadJson(row.payloadJson)}
                                      </pre>
                                    </details>
                                  </td>
                                </tr>
                              </Fragment>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                        当前日期暂无 G-NOW 原报文。
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </PCLayout>
  )
}
