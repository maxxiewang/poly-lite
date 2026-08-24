'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  AlertTriangle,
  BrainCircuit,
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
  RefreshCw,
  Sun,
  Thermometer,
  Wind,
  type LucideIcon,
} from 'lucide-react'

import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { CurrentPositionsPanel } from '@/components/polymarket/CurrentPositionsPanel'
import { TafTranslationPopover } from '@/app/focus-weather/components/TafTranslationPopover'
import type { WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'
import { readJsonResponse } from '@/utils/read-json-response'
import { getWeatherModelProductionRouteWindows, hasTrainedWeatherModel } from '@/services/weather-model/trained-stations'

const MetarReportsDialog = dynamic(() => import('@/app/focus-weather/components/MetarReportsDialog').then((module) => module.MetarReportsDialog), { ssr: false })
const WeatherEvidenceDialog = dynamic(() => import('@/app/focus-weather/components/WeatherEvidenceDialog').then((module) => module.WeatherEvidenceDialog), { ssr: false })
const WuForecastHistoryDialog = dynamic(() => import('@/app/focus-weather/components/WuForecastHistoryDialog').then((module) => module.WuForecastHistoryDialog), { ssr: false })
const MobileWeatherModelDialog = dynamic(() => import('@/app/m/focus-weather/MobileWeatherModelDialog').then((module) => module.MobileWeatherModelDialog), { ssr: false })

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
  modelForecastRoute?: 'taf_metar_fusion' | 'metar' | null
  updatedAt: string | null
}

type FocusRegionKey = 'asia' | 'europe' | 'america'

const PIN_STORAGE_KEY = 'poly-lite:focus-weather:pinned-city-ids'
const HIDDEN_STORAGE_KEY = 'poly-lite:focus-weather:hidden-city-ids'
const HIDDEN_REGION_STORAGE_KEY = 'poly-lite:focus-weather:hidden-region-keys'
const FOCUS_REGION_OPTIONS: Array<{ key: FocusRegionKey; label: string }> = [
  { key: 'asia', label: '亚' },
  { key: 'europe', label: '欧' },
  { key: 'america', label: '美' },
]
const EUROPE_LIKE_CITY_IDS = new Set([13, 14, 15, 16, 17, 42, 44])
const focusCities = cities
// 济南、郑州只紧邻排在深圳之前，使手机端与桌面端卡片顺序一致。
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

function getFocusRegion(city: City): FocusRegionKey {
  if (EUROPE_LIKE_CITY_IDS.has(city.id) || city.timezone.startsWith('Europe/')) return 'europe'
  if (city.timezone.startsWith('America/')) return 'america'
  return 'asia'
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

function formatReportWindowMinutes(airportCode: string | undefined) {
  const rule = airportCode ? REPORT_WINDOW_BY_ICAO[airportCode.toUpperCase()] : undefined
  return rule ? rule.reportMinutes.map((minute) => String(minute).padStart(2, '0')).join('/') : '--'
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
}

*/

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
  const timestamp = typeof value === 'number' ? value * 1000 : Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : null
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

function getForecastFreshness(source: 'wu' | 'taf', sourceTime: string | null, validToUtc?: string | null) {
  const now = Date.now()
  const sourceTimestamp = parseTimestampMs(sourceTime)
  const validToTimestamp = parseTimestampMs(validToUtc)
  if (validToTimestamp != null && validToTimestamp < now) return { label: '已过期', className: 'text-rose-600' }
  if (sourceTimestamp == null) return { label: '时间未知', className: 'text-slate-400' }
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

function getMetarWeatherPresentation(rawText: string | null | undefined): MetarWeatherPresentation {
  const raw = String(rawText ?? '').toUpperCase()
  if (/(?:^|\s)(?:[+-]?|VC)TS(?:RA|SN|GR|GS|PL)?(?:\s|=|$)/.test(raw)) return { label: '雷暴', Icon: CloudLightning, className: 'text-violet-600' }
  if (/(?:^|\s)(?:[+-]?)(?:FZRA|GR|GS|PL|IC)(?:\s|=|$)/.test(raw)) return { label: '冰雹/冻雨', Icon: CloudSnow, className: 'text-sky-600' }
  if (/(?:^|\s)(?:[+-]?)(?:SN|SG)(?:\s|=|$)/.test(raw)) return { label: '降雪', Icon: CloudSnow, className: 'text-sky-600' }
  if (/(?:^|\s)(?:[+-]?)(?:SH)?(?:RA|DZ)(?:\s|=|$)/.test(raw)) return { label: /(?:^|\s)\+/.test(raw) ? '强降雨' : '降雨', Icon: CloudRain, className: 'text-blue-600' }
  if (/(?:^|\s)(?:MI|BC|PR|VC)?FG(?:\s|=|$)/.test(raw)) return { label: '雾', Icon: CloudFog, className: 'text-slate-500' }
  if (/(?:^|\s)(?:BR|HZ|FU|VA|DU|SA|SS|DS)(?:\s|=|$)/.test(raw)) return { label: '能见度受限', Icon: Wind, className: 'text-amber-600' }
  if (/(?:^|\s)(?:OVC|VV)\d{3}|(?:^|\s)(?:OVC|VV)(?:\s|=|$)/.test(raw)) return { label: '阴天', Icon: Cloud, className: 'text-slate-600' }
  if (/(?:^|\s)BKN\d{3}(?:\s|=|$)/.test(raw)) return { label: '多云', Icon: Cloud, className: 'text-slate-500' }
  if (/(?:^|\s)(?:SCT|FEW)\d{3}(?:\s|=|$)/.test(raw)) return { label: '晴间多云', Icon: CloudSun, className: 'text-amber-500' }
  if (/(?:^|\s)(?:CAVOK|SKC|NSC|NCD)(?:\s|=|$)/.test(raw)) return { label: '晴朗', Icon: Sun, className: 'text-amber-500' }
  return { label: '天气未解析', Icon: Cloud, className: 'text-slate-400' }
}

async function loadCityState(city: City, dateSlug: string): Promise<FocusCityState> {
  const localDate = getLocalDateForCity(city)
  const marketDateSlug = getFormattedDateForCityUrl(city)
  const cityKey = city.airportCode?.trim().toUpperCase() ?? ''
  const [metarResponse, marketResponse, remarkResponse, wuForecastResponse, tafForecastResponse, modelInferenceResponse] = await Promise.all([
    fetch(`/api/weather-analysis/metar?cityId=${city.id}`, { cache: 'no-store' }),
    fetch(`/api/weather-analysis/market-rankings?date=${marketDateSlug}&cityId=${city.id}`, { cache: 'no-store' }),
    SHOW_DAILY_REMARK_UI && cityKey ? fetch(`/api/weather-cities/daily-remark?${new URLSearchParams({ cityKey, date: localDate }).toString()}`, { cache: 'no-store' }) : Promise.resolve(null),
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
    modelForecastRoute: latestModelInference?.predictionRoute ?? null,
    updatedAt: new Date().toISOString(),
  }
}

function createInitialStates() {
  return Object.fromEntries(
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
  )
}

function MobileLatestMetarPanel({ rows }: { rows: MetarRow[] }) {
  const latestRows = Array.from({ length: 3 }, (_, index) => rows[index] ?? null)

  return (
    <aside className="grid h-full grid-rows-3 divide-y divide-slate-100 border-r border-slate-100 bg-slate-50/70">
      {latestRows.map((metar, index) => {
        const weather = getMetarWeatherPresentation(metar?.raw_text)
        const WeatherIcon = weather.Icon
        return (
          <div key={metar ? `${metar.observed_at_utc}:${metar.raw_text}` : `empty-${index}`} className="flex min-w-0 items-center gap-1.5 px-2 py-1" title={metar?.raw_text || '暂无对应的 METAR 报文'}>
            <WeatherIcon size={17} strokeWidth={2.1} className={`shrink-0 ${weather.className}`} aria-hidden="true" />
            <div className="min-w-0 leading-tight">
              <div className="font-mono text-[11px] font-bold tabular-nums text-slate-700">{formatTime(metar?.observed_at_local)}</div>
              <div className="truncate text-[10px] font-semibold text-slate-400">{metar ? weather.label : '暂无 METAR'}</div>
            </div>
            <div className="ml-auto shrink-0 font-mono text-xs font-bold tabular-nums text-slate-900">{formatTemp(metar?.temp_c)}</div>
          </div>
        )
      })}
    </aside>
  )
}

function MobileMarketRow({ market }: { market: MarketRank }) {
  return (
    <div className="grid min-h-[46px] grid-cols-[minmax(0,1fr)_34px_34px] items-center gap-1 px-4 py-1">
      <div className="min-w-0 truncate text-[13px] font-semibold text-slate-950">{compactMarketLabel(market.label)}</div>
      <div className="text-right text-[13px] font-semibold text-emerald-700">{formatPoints(market.yesPrice)}</div>
      <div className="text-right text-[13px] font-semibold text-rose-600">{formatPoints(market.noPrice)}</div>
    </div>
  )
}

function MobileFocusWeatherCard({
  state,
  pinned,
  onTogglePin,
  onHide,
  onOpenEvidence,
  onOpenModel,
  onOpenMetarReports,
  onOpenWuHistory,
  onRefresh,
  onSaveDailyRemark,
}: {
  state: FocusCityState
  pinned: boolean
  onTogglePin: () => void
  onHide: () => void
  onOpenEvidence: () => void
  onOpenModel: () => void
  onOpenMetarReports: () => void
  onOpenWuHistory: () => void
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
  const dailyRemark = state.dailyRemark?.remark.trim() ?? ''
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
    if (!remarkEditing) setRemarkDraft(state.dailyRemark?.remark ?? '')
  }, [remarkEditing, state.dailyRemark?.remark])

  useEffect(() => {
    setLocalTime(getLocalTimeForCity(city))
    const timer = window.setInterval(() => setLocalTime(getLocalTimeForCity(city)), 30_000)
    return () => window.clearInterval(timer)
  }, [city])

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
      <div className="border-b border-slate-100 px-3 py-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <a href={eventHref} target="_blank" rel="noreferrer" className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-base font-bold text-slate-950">{city.nameCn}</span>
              <span className="shrink-0 font-mono text-xs font-bold text-slate-500">{city.airportCode || '--'}</span>
            </a>
            <div className="mt-1 flex items-center gap-1.5 overflow-hidden text-[11px] font-semibold">
              <span className="shrink-0 font-mono tabular-nums text-blue-600">{localTime}</span>
              {modelRouteSwitchLabel ? <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-violet-600" title="生产主路切换时间（当地时间）">{modelRouteSwitchLabel}</span> : null}
              <span className="shrink-0 font-mono text-slate-400">{formatReportWindowMinutes(city.airportCode)}</span>
              <span className="truncate text-slate-400">更新 {formatTime(state.updatedAt)}</span>
              <button
                type="button"
                onClick={onOpenMetarReports}
                className="ml-auto shrink-0 rounded bg-slate-50 px-1.5 py-0.5 font-mono text-slate-600 transition active:bg-blue-50"
                title="查看当天 METAR 原报文与中文解读"
                aria-label={`查看${city.nameCn}当天 ${metar.count} 条 METAR`}
              >
                M{metar.count}
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {hasTrainedWeatherModel(city.airportCode) ? (
              <>
                <button
                  type="button"
                  onClick={onOpenModel}
                  title="查看模型推理"
                  aria-label={`查看${city.nameCn}模型推理`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-violet-200 bg-violet-50 text-violet-700 active:bg-violet-100"
                >
                  <BrainCircuit size={15} />
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={onTogglePin}
              title={pinned ? '取消置顶' : '置顶'}
              className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
                pinned ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-white text-slate-500'
              }`}
            >
              <Pin size={14} />
            </button>
            <button
              type="button"
              onClick={onOpenEvidence}
              title="机场实况与模型温度曲线"
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500"
            >
              <LineChart size={14} />
            </button>
            <button type="button" onClick={onHide} title="隐藏" className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500"><EyeOff size={14} /></button>
            <button type="button" onClick={onRefresh} disabled={state.loading} title="刷新" className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 disabled:opacity-50"><RefreshCw size={14} className={state.loading ? 'animate-spin' : ''} /></button>
          </div>
        </div>

        <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-50/80 p-1">
          {state.modelForecastTmaxC != null ? (
            <button
              type="button"
              onClick={onOpenModel}
              className="col-span-2 inline-flex h-7 min-w-0 items-center justify-center gap-1.5 rounded-md bg-white px-2 shadow-sm ring-1 ring-slate-200 transition active:bg-violet-50 focus:outline-none focus:ring-2 focus:ring-violet-400"
              title={`T+M：${modelFusionHigh} / M：${modelMetarHigh} / 当前主路：${modelRouteLabel}`}
              aria-label={`查看${city.nameCn}自有模型最高温预测`}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" aria-hidden="true" />
              <span className="text-[11px] font-bold tracking-wide text-slate-700">模型</span>
              {state.modelFusionTmaxC != null || state.modelForecastRoute === 'taf_metar_fusion' ? (
                <span className={`inline-flex items-baseline gap-0.5 rounded border-l px-1 py-0.5 ${state.modelForecastRoute === 'taf_metar_fusion' ? 'border-violet-300 bg-violet-100 ring-1 ring-violet-300' : 'border-slate-200'}`}>
                  <span className="text-[9px] font-bold text-violet-600">T+M</span>
                  <span className="font-mono text-xs font-bold tabular-nums text-slate-900">{modelFusionHigh}</span>
                </span>
              ) : (
                <><span className="font-mono text-xs font-bold tabular-nums text-slate-900">{modelForecastHigh}</span><span className="text-[9px] font-bold text-slate-400">{modelRouteLabel}</span></>
              )}
              {state.modelMetarTmaxC != null || state.modelForecastRoute === 'metar' ? (
                <span className={`inline-flex items-baseline gap-0.5 rounded border-l px-1 py-0.5 ${state.modelForecastRoute === 'metar' ? 'border-emerald-300 bg-emerald-100 ring-1 ring-emerald-300' : 'border-slate-200'}`}>
                  <span className="text-[9px] font-bold text-emerald-600">M</span>
                  <span className="font-mono text-xs font-bold tabular-nums text-slate-900">{modelMetarHigh}</span>
                </span>
              ) : null}
            </button>
          ) : null}
            <button
              type="button"
              onClick={onOpenWuHistory}
            className="inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded-md bg-white px-1.5 shadow-sm ring-1 ring-slate-200 transition active:bg-amber-50 focus:outline-none focus:ring-2 focus:ring-amber-400"
            title={wuForecastTitle}
            aria-label={`查看${city.nameCn} WU 当日预测走势`}
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
            <span className="shrink-0 text-[11px] font-bold tracking-wide text-slate-700">WU</span>
            <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-slate-900">{wuForecastHigh}</span>
            <span className={`min-w-0 truncate border-l border-slate-200 pl-1 text-[10px] font-semibold ${wuFreshness.className}`}>
              {wuFreshness.label}
            </span>
          </button>
          {state.tafForecastHighC != null ? (
            <div className="min-w-0 [&>button]:w-full [&>button]:justify-center [&>button]:gap-1 [&>button]:px-1.5">
              <TafTranslationPopover
                city={city}
                displayHigh={tafForecastHigh}
                freshnessLabel={tafFreshness.label}
                freshnessClassName={tafFreshness.className}
                issueTimeUtc={state.tafForecastIssueTimeUtc}
                validFromUtc={state.tafForecastValidFromUtc ?? null}
                validToUtc={state.tafForecastValidToUtc}
              />
            </div>
          ) : null}
        </div>

      </div>

      {state.error ? (
        <div className="flex items-start gap-2 border-b border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span>{state.error}</span></div>
      ) : null}

      {SHOW_DAILY_REMARK_UI ? (
        <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-2">
        {remarkEditing ? (
          <div className="space-y-2"><textarea value={remarkDraft} onChange={(event) => setRemarkDraft(event.target.value)} rows={2} className="block w-full resize-none rounded border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-blue-300" placeholder="添加今日 Remark" /><div className="flex items-center justify-end gap-2">{remarkError ? <span className="mr-auto text-xs font-semibold text-rose-600">{remarkError}</span> : null}<button type="button" onClick={() => { setRemarkDraft(state.dailyRemark?.remark ?? ''); setRemarkEditing(false) }} className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-500">取消</button><button type="button" onClick={() => void saveRemark()} disabled={remarkSaving} className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-bold text-blue-700 disabled:opacity-60">{remarkSaving ? '保存中' : '保存'}</button></div></div>
        ) : (
          <button type="button" onClick={() => setRemarkEditing(true)} className="flex w-full items-start gap-2 text-left text-xs"><FileText size={14} className={dailyRemark ? 'mt-0.5 shrink-0 text-blue-600' : 'mt-0.5 shrink-0 text-slate-400'} /><span className={dailyRemark ? 'line-clamp-2 font-medium leading-relaxed text-slate-700' : 'font-semibold text-slate-400'}>{dailyRemark || '添加今日 Remark'}</span></button>
        )}
        </div>
      ) : null}

      <div>
        {state.loading && !markets.length ? (
          <div className="flex h-24 items-center justify-center text-sm text-slate-500">正在加载...</div>
        ) : null}
        {!state.loading && !markets.length ? (
          <div className="flex h-24 items-center justify-center text-sm text-slate-500">暂无可展示盘口</div>
        ) : null}
        {markets.length ? (
          <div className="grid grid-cols-[126px_minmax(0,1fr)] border-t border-slate-100">
            <MobileLatestMetarPanel rows={state.metarRows} />
            <div className="grid grid-rows-3 divide-y divide-slate-100">
              {markets.slice(0, 3).map((market) => (
                <MobileMarketRow key={market.id} market={market} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </article>
  )
}

export default function MobileFocusWeatherPage() {
  const [cityStates, setCityStates] = useState<Record<number, FocusCityState>>(() => createInitialStates())
  const [pinnedCityIds, setPinnedCityIds] = useState<number[]>([])
  const [hiddenCityIds, setHiddenCityIds] = useState<number[]>([])
  const [hiddenRegionKeys, setHiddenRegionKeys] = useState<FocusRegionKey[]>([])
  const [modelCitiesOnly, setModelCitiesOnly] = useState(false)
  const [tafCitiesOnly, setTafCitiesOnly] = useState(true)
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [modelCity, setModelCity] = useState<City | null>(null)
  const [metarReports, setMetarReports] = useState<{ city: City; rows: MetarRow[] } | null>(null)
  const [wuHistory, setWuHistory] = useState<{ city: City; targetLocalDate: string | null } | null>(null)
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
      const validKeys = new Set(FOCUS_REGION_OPTIONS.map((region) => region.key))
      const parsed = raw ? JSON.parse(raw) as unknown : []
      if (Array.isArray(parsed)) setHiddenRegionKeys(parsed.filter((item): item is FocusRegionKey => typeof item === 'string' && validKeys.has(item as FocusRegionKey)))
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
        setCityStates((current) => ({ ...current, [city.id]: next }))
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
      console.warn('[focus-weather-mobile] TAF auto refresh failed', error)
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
            state.modelForecastRoute === latest.predictionRoute
            && state.modelForecastTmaxC === latest.predictedTmaxC
            && state.modelFusionTmaxC === latest.fusionPredictionC
            && state.modelMetarTmaxC === latest.metarPredictionC
          ) continue
          next[cityId] = {
            ...state,
            modelForecastTmaxC: latest.predictedTmaxC,
            modelFusionTmaxC: latest.fusionPredictionC,
            modelMetarTmaxC: latest.metarPredictionC,
            modelForecastRoute: latest.predictionRoute,
          }
          changed = true
        }
        return changed ? next : current
      })
    } catch (error) {
      console.warn('[focus-weather-mobile] model inference auto refresh failed', error)
    } finally {
      modelRefreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshModelForecasts()
    }
    const timer = window.setInterval(refreshWhenVisible, 30_000)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [refreshModelForecasts])

  function togglePin(cityId: number) {
    setPinnedCityIds((current) => {
      if (current.includes(cityId)) return current.filter((id) => id !== cityId)
      return [cityId, ...current]
    })
  }

  function hideCity(cityId: number) {
    setHiddenCityIds((current) => (current.includes(cityId) ? current : [...current, cityId]))
  }

  function toggleRegion(regionKey: FocusRegionKey) {
    setHiddenRegionKeys((current) => current.includes(regionKey) ? current.filter((key) => key !== regionKey) : [...current, regionKey])
  }

  async function saveDailyRemark(city: City, remark: string) {
    const cityKey = city.airportCode?.trim().toUpperCase()
    if (!cityKey) throw new Error('缺少机场四字码，无法保存 Remark')
    const response = await fetch('/api/weather-cities/daily-remark', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ cityKey, date: getLocalDateForCity(city), remark }),
    })
    const payload = (await response.json()) as DailyRemarkResponse
    if (!response.ok || !payload.success) throw new Error(payload.detail || payload.error || 'Remark 保存失败')
    setCityStates((current) => {
      const state = current[city.id]
      return state ? { ...current, [city.id]: { ...state, dailyRemark: payload.dailyRemark ?? null } } : current
    })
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

  return (
    <div className="min-h-full bg-slate-100">
      <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-3 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Thermometer className="h-5 w-5 text-rose-600" />
              <h1 className="text-base font-semibold text-slate-950">focus-weather</h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {hiddenCityIds.length || hiddenRegionKeys.length || modelCitiesOnly || tafCitiesOnly ? (
              <button
                type="button"
                onClick={() => { setHiddenCityIds([]); setHiddenRegionKeys([]); setModelCitiesOnly(false); setTafCitiesOnly(false) }}
                className="rounded border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700"
              >
                全部展示
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={loadingAll}
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 disabled:opacity-50"
              title="刷新全部"
            >
              <RefreshCw className={`h-4 w-4 ${loadingAll ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
        <div className="mt-2 flex items-center gap-1">
          <div className="flex flex-1 items-center gap-1 rounded border border-slate-200 bg-slate-50 p-1">
            {FOCUS_REGION_OPTIONS.map((region) => {
              const hidden = hiddenRegionKeys.includes(region.key)
              return (
                <button key={region.key} type="button" onClick={() => toggleRegion(region.key)} className={`flex h-7 flex-1 items-center justify-center gap-1 rounded text-xs font-bold ${hidden ? 'text-slate-400 line-through' : 'bg-white text-slate-700 shadow-sm'}`}>
                  {region.label}<span className="font-mono text-[10px] text-slate-400">{regionCounts[region.key]}</span>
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
            className={`inline-flex h-9 shrink-0 items-center gap-1 rounded border px-2 text-xs font-bold transition ${
              modelCitiesOnly
                ? 'border-violet-300 bg-violet-50 text-violet-700'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
            title={modelCitiesOnly ? '恢复展示全部城市' : '仅展示已配置训练模型的城市'}
            aria-pressed={modelCitiesOnly}
          >
            <BrainCircuit size={14} />
            模型城市{modelCityCount}
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !tafCitiesOnly
              setTafCitiesOnly(next)
              if (next) setModelCitiesOnly(false)
            }}
            className={`inline-flex h-9 shrink-0 items-center gap-1 rounded border px-2 text-xs font-bold transition ${
              tafCitiesOnly
                ? 'border-sky-300 bg-sky-50 text-sky-700'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
            title={tafCitiesOnly ? '恢复展示全部城市' : '仅展示已有TAF报文的城市'}
            aria-pressed={tafCitiesOnly}
          >
            <CloudSun size={14} />
            TAF城市{tafCityCount}
          </button>
        </div>
      </div>

      <div className="px-3 pt-3">
        <CurrentPositionsPanel compact />
      </div>

      <div className="grid gap-3 px-3 py-3">
        {orderedStates.map((state) => (
          <MobileFocusWeatherCard
            key={state.city.id}
            state={state}
            pinned={pinnedCityIds.includes(state.city.id)}
            onTogglePin={() => togglePin(state.city.id)}
            onHide={() => hideCity(state.city.id)}
            onOpenEvidence={() => setEvidenceCity(state.city)}
            onOpenModel={() => setModelCity(state.city)}
            onOpenMetarReports={() => setMetarReports({ city: state.city, rows: state.metarRows })}
            onOpenWuHistory={() => setWuHistory({ city: state.city, targetLocalDate: state.wuForecastTargetLocalDate })}
            onRefresh={() => void refreshCity(state.city)}
            onSaveDailyRemark={(remark) => saveDailyRemark(state.city, remark)}
          />
        ))}
      </div>

      {evidenceCity ? (
        <WeatherEvidenceDialog city={evidenceCity} marketLines={evidenceMarketLines} decisionExperimentLayout="mobile" onClose={() => setEvidenceCity(null)} />
      ) : null}
      {modelCity ? <MobileWeatherModelDialog city={modelCity} onClose={() => setModelCity(null)} /> : null}
      {metarReports ? (
        <MetarReportsDialog
          city={metarReports.city}
          rows={metarReports.rows}
          onClose={() => setMetarReports(null)}
        />
      ) : null}
      {wuHistory ? (
        <WuForecastHistoryDialog
          key={`${wuHistory.city.id}:${wuHistory.targetLocalDate ?? 'latest'}`}
          city={wuHistory.city}
          targetLocalDate={wuHistory.targetLocalDate}
          onClose={() => setWuHistory(null)}
        />
      ) : null}
    </div>
  )
}
