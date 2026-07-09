import { weatherCityRepository, type WeatherCityWithTradingLogs } from '@/database/repositories/weather-city-repository'
import { weatherShadowRepository } from '@/database/repositories/weather-shadow-repository'
import type { City } from '@/app/weatherlist/types'
import WebSocket from 'ws'
import {
  evaluateWeatherShadowFlashCrashLine,
  evaluateWeatherShadowLinePair,
  defaultWeatherShadowSignalConfig,
  type FlashWindowFrame,
  type WeatherShadowFlashCrashStrategy,
} from './signal-engine'
import { executeWeatherShadowFlashCrashSignalFast, executeWeatherShadowSignal } from './polymarket-executor'
import { citySignalWindowState, isCitySignalWindow } from './report-window-config'
import type { ClobCaptureRawEventInput, WeatherShadowLineState, WeatherShadowRuntimeDetails, WeatherShadowSignalInput } from './types'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const HISTORY_MS = Number(process.env.WEATHER_SHADOW_HISTORY_MS ?? 2 * 60_000)
const LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_LOOKBACK_MS ?? 35_000)
const FAST_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_FAST_LOOKBACK_MS ?? 15_000)
const BURST_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_BURST_LOOKBACK_MS ?? 5_000)
const FLASH_CRASH_BURST_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_BURST_LOOKBACK_MS ?? 5_000)
const FLASH_CRASH_FAST_MID_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_FAST_MID_LOOKBACK_MS ?? 3_000)
const FLASH_CRASH_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_LOOKBACK_MS ?? 10_000)
const FLASH_CRASH_MID_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_MID_LOOKBACK_MS ?? 15_000)
const FLASH_CRASH_LONG_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_LONG_LOOKBACK_MS ?? 20_000)
const TRADE_HISTORY_MS = Number(process.env.WEATHER_SHADOW_TRADE_HISTORY_MS ?? 60_000)
const PRIOR_LOOKBACK_MS = Number(process.env.WEATHER_SHADOW_PRIOR_LOOKBACK_MS ?? 60_000)
const DISCOVERY_INTERVAL_MS = Number(process.env.WEATHER_SHADOW_DISCOVERY_INTERVAL_MS ?? 2 * 60_000)
const EVALUATE_INTERVAL_MS = Number(process.env.WEATHER_SHADOW_EVALUATE_INTERVAL_MS ?? 250)
const SAMPLE_INTERVAL_MS = Number(process.env.WEATHER_SHADOW_SAMPLE_INTERVAL_MS ?? 1000)
const PRICE_SNAPSHOT_INTERVAL_MS = Number(process.env.WEATHER_SHADOW_PRICE_SNAPSHOT_INTERVAL_MS ?? 60_000)
const PRICE_SNAPSHOT_RETENTION_MS = Number(process.env.WEATHER_SHADOW_PRICE_SNAPSHOT_RETENTION_MS ?? 6 * 60 * 60_000)
const FLASH_TRADE_CAPTURE_SYNC_INTERVAL_MS = Number(process.env.FLASH_TRADE_CAPTURE_SYNC_INTERVAL_MS ?? 500)
const FLASH_TRADE_CAPTURE_FLUSH_INTERVAL_MS = Number(process.env.FLASH_TRADE_CAPTURE_FLUSH_INTERVAL_MS ?? 1_000)
const FLASH_TRADE_CONFIRM_PRE_MS = Number(process.env.FLASH_TRADE_CONFIRM_PRE_MS ?? 20_000)
const FLASH_TRADE_CONFIRM_POST_MS = Number(process.env.FLASH_TRADE_CONFIRM_POST_MS ?? 20_000)
const FLASH_TRADE_CONFIRM_PRICE_BAND = Number(process.env.FLASH_TRADE_CONFIRM_PRICE_BAND ?? 0.1)
const FLASH_TRADE_CONFIRM_MIN_NOTIONAL = Number(process.env.FLASH_TRADE_CONFIRM_MIN_NOTIONAL ?? 1)
const FLASH_CRASH_VOLATILE_HISTORY_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_HISTORY_MS ?? 6 * 60 * 60_000)
const FLASH_CRASH_VOLATILE_BLOCK_TTL_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_BLOCK_TTL_MS ?? 45 * 60_000)
const FLASH_CRASH_VOLATILE_WINDOW_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_WINDOW_MS ?? 10 * 60_000)
const FLASH_CRASH_VOLATILE_MIN_RANGE = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_MIN_RANGE ?? 0.4)
const FLASH_CRASH_VOLATILE_FAST_WINDOW_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_FAST_WINDOW_MS ?? 3 * 60_000)
const FLASH_CRASH_VOLATILE_FAST_MIN_RANGE = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_FAST_MIN_RANGE ?? 0.3)
const FLASH_CRASH_VOLATILE_SAMPLE_INTERVAL_MS = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_SAMPLE_INTERVAL_MS ?? 10_000)
const FLASH_CRASH_VOLATILE_MIN_BID_STEP = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_VOLATILE_MIN_BID_STEP ?? 0.01)
const ARMED_TTL_MS = Number(process.env.WEATHER_SHADOW_ARMED_TTL_MS ?? 5 * 60_000)
const SWITCH_ENGINE_ENABLED = (process.env.WEATHER_SHADOW_SWITCH_ENGINE_ENABLED ?? 'false').toLowerCase() === 'true'
const FLASH_CRASH_FAST_MID_ENABLED = (process.env.WEATHER_SHADOW_FLASH_CRASH_FAST_MID_ENABLED ?? 'true').toLowerCase() !== 'false'
const FLASH_CRASH_EFFECTIVE_LOWEST_MAX_NO_ASK = Number(process.env.WEATHER_SHADOW_FLASH_CRASH_EFFECTIVE_LOWEST_MAX_NO_ASK ?? 0.99)
const LOCAL_ACTIVE_START_HOUR = Number(process.env.WEATHER_SHADOW_LOCAL_ACTIVE_START_HOUR ?? 8)
const LOCAL_ACTIVE_END_HOUR = Number(process.env.WEATHER_SHADOW_LOCAL_ACTIVE_END_HOUR ?? 19)
const LOCAL_ACTIVE_HOURS_ENABLED = (process.env.WEATHER_SHADOW_LOCAL_ACTIVE_HOURS_ENABLED ?? 'true').toLowerCase() !== 'false'
const WS_STALE_MS = Number(process.env.WEATHER_SHADOW_WS_STALE_MS ?? 120_000)
const FOLLOWUP_SECONDS = (process.env.WEATHER_SHADOW_FOLLOWUPS ?? '30,120')
  .split(',')
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isInteger(value) && value > 0)

function numberEnv(name: string, fallback: number) {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

const FLASH_CRASH_SIGNAL_CONFIG = {
  ...defaultWeatherShadowSignalConfig,
  flashCrashBidAskAmountMinDrop: numberEnv('WEATHER_SHADOW_FLASH_CRASH_BID_ASK_AMOUNT_MIN_DROP', defaultWeatherShadowSignalConfig.flashCrashBidAskAmountMinDrop),
  flashCrashNoBidAskRiseMinBidRise: numberEnv('WEATHER_SHADOW_FLASH_CRASH_NO_BID_RISE_MIN', defaultWeatherShadowSignalConfig.flashCrashNoBidAskRiseMinBidRise),
  flashCrashNoBidAskRiseMinAskRise: numberEnv('WEATHER_SHADOW_FLASH_CRASH_NO_ASK_RISE_MIN', defaultWeatherShadowSignalConfig.flashCrashNoBidAskRiseMinAskRise),
  flashCrashNoBidAskRiseMinMidRise: numberEnv('WEATHER_SHADOW_FLASH_CRASH_NO_MID_RISE_MIN', defaultWeatherShadowSignalConfig.flashCrashNoBidAskRiseMinMidRise),
  flashCrashFastNoMidRiseMin: numberEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_NO_MID_RISE_MIN', defaultWeatherShadowSignalConfig.flashCrashFastNoMidRiseMin),
}

type GammaMarket = {
  id?: string
  question?: string
  slug?: string
  groupItemTitle?: string
  outcomes?: string | unknown[]
  clobTokenIds?: string | unknown[]
  conditionId?: string
  active?: boolean
  closed?: boolean
  archived?: boolean
  acceptingOrders?: boolean
}

type GammaEvent = {
  id?: string
  slug?: string
  title?: string
  markets?: GammaMarket[]
}

type ShadowRegion = 'asia' | 'europe' | 'americas' | 'other' | 'all'

type ShadowLine = {
  label: string
  tempC: number
  marketId: string
  question: string
  yesAssetId: string
  noAssetId: string
}

type ShadowGroup = {
  city: City
  eventId: string
  eventSlug: string
  eventTitle: string
  lines: ShadowLine[]
}

type ShadowPair = {
  key: string
  group: ShadowGroup
  oldLine: ShadowLine
  newLine: ShadowLine
}

type AssetState = {
  assetId: string
  bestBid: number | null
  bestAsk: number | null
  lastTradePrice: number | null
  lastRecordedBid: number | null
  lastRecordedAsk: number | null
  lastRecordedTradePrice: number | null
  samples: Array<{ t: number; p: number; bid: number | null; ask: number | null; trade: number | null }>
  longBidSamples: Array<{ t: number; bid: number }>
  lastLongBidSampleAt: number | null
  lastLongBidSampleBid: number | null
  trades: Array<{ t: number; price: number; size: number; side: 'BUY' | 'SELL' }>
}

type RejectedCandidate = WeatherShadowRuntimeDetails['topRejected'][number]

const FLASH_STRATEGY_WINDOWS: Record<WeatherShadowFlashCrashStrategy, ReadonlyArray<3 | 5 | 10 | 15 | 20>> = {
  bid_ask_amount_drop: [5, 10, 15],
  no_bid_ask_rise: [5, 10],
  no_mid_fast_rise: [3],
}

type ArmedPair = {
  pairKey: string
  armedAt: number
  oldYes: number
  oldNo: number
  newYes: number
  entry: number
  oldYesHistoryMedian30m: number
  oldYesHistorySampleCount30m: number
}

type FlashTradeCaptureSession = {
  id: number
  yesAssetId: string
  noAssetId: string
}

type FlashTradeCaptureQueuedEvent = {
  sessionId: number
  assetId: string
  tokenSide: 'YES' | 'NO'
  tradeSide: 'BUY' | 'SELL'
  price: number
  size: number
  notional: number
  tradeTimestamp: string
  receivedAt: string
  raw: unknown
}

type ClobCaptureQueuedEvent = ClobCaptureRawEventInput

type FlashCrashVolatileBlocked = {
  assetId: string
  city: string
  eventSlug: string
  eventTitle: string
  line: string
  tempC: number | null
  yesAssetId: string
  noAssetId: string
  windowStartAt: string
  windowEndAt: string
  lowBid: number
  highBid: number
  range: number
  windowLabel: string
  detectedAt: string
  expiresAt: string
}

type FlashConfirmationTrade = {
  assetId: string
  tokenSide: 'YES' | 'NO'
  tradeSide: 'BUY' | 'SELL'
  price: number
  size: number
  notional: number
  tradeTimestamp: string
}

function mapWeatherCity(row: WeatherCityWithTradingLogs): City {
  return {
    id: row.legacy_id ?? row.id,
    dbId: row.id,
    nameEn: row.name_en,
    nameCn: row.name_cn,
    country: row.country,
    countryEn: row.country_en,
    timezone: row.timezone,
    utcOffset: row.utc_offset ?? '',
    airportName: row.airport_name ?? undefined,
    airportCode: row.airport_code ?? undefined,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    grade: row.grade,
    tradingNotesLog: row.latest_trading_note ?? row.trading_notes_log,
    tradingLogs: row.trading_logs.map((log) => ({
      id: log.id,
      note: log.note,
      source: log.source,
      createdAt: log.created_at,
      updatedAt: log.updated_at,
    })),
  }
}

function parseRegions(input = process.env.WEATHER_SHADOW_REGIONS ?? 'all'): ShadowRegion[] {
  const values = input
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item): item is ShadowRegion => item === 'asia' || item === 'europe' || item === 'americas' || item === 'other' || item === 'all')
  return values.length ? values : ['all']
}

function cityRegion(city: City): ShadowRegion {
  if (city.timezone.startsWith('Asia/')) return 'asia'
  if (city.timezone.startsWith('Europe/')) return 'europe'
  if (city.timezone.startsWith('America/')) return 'americas'
  return 'other'
}

function cityMatchesRegions(city: City, regions: ShadowRegion[]) {
  return regions.includes('all') || regions.includes(cityRegion(city))
}

function volatileExpiresAt(detectedAtMs: number) {
  return new Date(detectedAtMs + FLASH_CRASH_VOLATILE_BLOCK_TTL_MS).toISOString()
}

function cityLocalHour(city: City, date = new Date()) {
  try {
    const hour = new Intl.DateTimeFormat('en-US', {
      timeZone: city.timezone,
      hour: 'numeric',
      hour12: false,
    }).format(date)
    const parsed = Number(hour)
    if (!Number.isInteger(parsed)) return null
    return parsed === 24 ? 0 : parsed
  } catch {
    return null
  }
}

function isWithinLocalActiveHours(city: City, date = new Date()) {
  if (!LOCAL_ACTIVE_HOURS_ENABLED) return true
  const hour = cityLocalHour(city, date)
  if (hour == null) return true
  if (LOCAL_ACTIVE_START_HOUR === LOCAL_ACTIVE_END_HOUR) return true
  if (LOCAL_ACTIVE_START_HOUR < LOCAL_ACTIVE_END_HOUR) {
    return hour >= LOCAL_ACTIVE_START_HOUR && hour < LOCAL_ACTIVE_END_HOUR
  }
  return hour >= LOCAL_ACTIVE_START_HOUR || hour < LOCAL_ACTIVE_END_HOUR
}

function dateSlug(date = new Date()) {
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

function cityDateSlug(city: City, date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: city.timezone,
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).formatToParts(date)
    const month = parts.find((part) => part.type === 'month')?.value.toLowerCase()
    const day = parts.find((part) => part.type === 'day')?.value
    const year = parts.find((part) => part.type === 'year')?.value
    if (month && day && year) return `${month}-${day}-${year}`
  } catch {
    // Fall back to server-local date if the configured city timezone is invalid.
  }
  return dateSlug(date)
}

function eventSlug(cityNameEn: string, slugDate: string) {
  return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${slugDate}`
}

function parseJsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function compactMarketLabel(market: GammaMarket) {
  const raw = market.groupItemTitle || market.question || 'Unknown'
  return raw
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function parseTemperature(label: string) {
  const match = label.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const value = Number(match[0])
  return Number.isFinite(value) ? value : null
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function toTradeSide(value: unknown): 'BUY' | 'SELL' | null {
  const side = String(value ?? '').toUpperCase()
  return side === 'BUY' || side === 'SELL' ? side : null
}

function toTimestampMs(value: unknown) {
  const parsed = toNumber(value)
  return parsed != null && parsed > 0 ? parsed : Date.now()
}

function getCurrentPrice(state: AssetState | undefined) {
  if (!state) return null
  if (state.bestBid != null) return state.bestBid
  return state.lastTradePrice
}

function getFillPrice(state: AssetState | undefined) {
  if (!state) return null
  if (state.bestAsk != null) return state.bestAsk
  return state.lastTradePrice
}

function priceAtOrBefore(state: AssetState | undefined, msAgo: number) {
  if (!state) return null
  const cutoff = Date.now() - msAgo
  let candidate: number | null = null
  for (const sample of state.samples) {
    if (sample.t <= cutoff) candidate = sample.p
    else break
  }
  return candidate
}

function sampleAtOrBefore(state: AssetState | undefined, msAgo: number) {
  if (!state) return null
  const cutoff = Date.now() - msAgo
  let candidate: AssetState['samples'][number] | null = null
  for (const sample of state.samples) {
    if (sample.t <= cutoff) candidate = sample
    else break
  }
  return candidate
}

function maxSince(state: AssetState | undefined, msAgo: number) {
  if (!state) return null
  const cutoff = Date.now() - msAgo
  const prices = state.samples.filter((sample) => sample.t >= cutoff).map((sample) => sample.p)
  return prices.length ? Math.max(...prices) : null
}

function isOpenMarket(market: GammaMarket) {
  return Boolean(market.id && market.active && !market.archived && !market.closed && market.acceptingOrders !== false)
}

function extractLine(market: GammaMarket): ShadowLine | null {
  if (!isOpenMarket(market)) return null
  const label = compactMarketLabel(market)
  const tempC = parseTemperature(label)
  if (tempC == null) return null

  const outcomes = parseJsonArray(market.outcomes).map((item) => String(item).toLowerCase())
  const tokenIds = parseJsonArray(market.clobTokenIds).map(String)
  const yesIndex = outcomes.findIndex((outcome) => outcome === 'yes')
  const noIndex = outcomes.findIndex((outcome) => outcome === 'no')
  if (yesIndex < 0 || noIndex < 0 || !tokenIds[yesIndex] || !tokenIds[noIndex]) return null

  return {
    label,
    tempC,
    marketId: market.id!,
    question: market.question ?? '',
    yesAssetId: tokenIds[yesIndex],
    noAssetId: tokenIds[noIndex],
  }
}

async function fetchEventBySlug(slug: string): Promise<GammaEvent | null> {
  const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
    cache: 'no-store',
    headers: { 'User-Agent': 'poly-lite-weather-shadow/0.1' },
  })
  if (!response.ok) throw new Error(`Gamma API returned ${response.status}`)
  const payload = (await response.json()) as GammaEvent[]
  return payload[0] ?? null
}

export class WeatherShadowWatcher {
  private groups: ShadowGroup[] = []
  private pairs: ShadowPair[] = []
  private pairByKey = new Map<string, ShadowPair>()
  private lineByKey = new Map<string, { group: ShadowGroup; line: ShadowLine }>()
  private lineByYesAssetId = new Map<string, { group: ShadowGroup; line: ShadowLine }>()
  private yesAssetIds = new Set<string>()
  private volatileBlocked = new Map<string, FlashCrashVolatileBlocked>()
  private assetToPairKeys = new Map<string, Set<string>>()
  private assetToLineKeys = new Map<string, Set<string>>()
  private dirtyPairKeys = new Set<string>()
  private dirtyLineKeys = new Set<string>()
  private states = new Map<string, AssetState>()
  private ws: WebSocket | null = null
  private stopped = true
  private discoveryTimer: ReturnType<typeof setTimeout> | null = null
  private staleCheckTimer: ReturnType<typeof setInterval> | null = null
  private sampleTimer: ReturnType<typeof setInterval> | null = null
  private snapshotTimer: ReturnType<typeof setInterval> | null = null
  private captureSyncTimer: ReturnType<typeof setInterval> | null = null
  private captureFlushTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private trailingEvaluateTimer: ReturnType<typeof setTimeout> | null = null
  private armedPairs = new Map<string, ArmedPair>()
  private captureSessions = new Map<number, FlashTradeCaptureSession>()
  private captureByAssetId = new Map<string, Set<number>>()
  private captureQueue: FlashTradeCaptureQueuedEvent[] = []
  private clobCaptureQueue: ClobCaptureQueuedEvent[] = []
  private seenSignals = new Set<string>()
  private lastAssetKey = ''
  private regions = parseRegions()
  private details: WeatherShadowRuntimeDetails = {
    regions: this.regions,
    switchEngineEnabled: SWITCH_ENGINE_ENABLED,
    wsStatus: 'idle',
    lastDiscoveryAt: null,
    discoveredCityCount: 0,
    localActiveHoursEnabled: LOCAL_ACTIVE_HOURS_ENABLED,
    skippedInactiveLocalTimeCityCount: 0,
    skippedInactiveLocalTimeCities: [],
    discoveredGroupCount: 0,
    subscribedAssetCount: 0,
    lastWsOpenAt: null,
    lastWsMessageAt: null,
    wsMessageCount: 0,
    evaluatedPairCount: 0,
    trailingEvaluateCount: 0,
    armedPairCount: 0,
    missingLookbackCount: 0,
    belowScoreCount: 0,
    signalCount: 0,
    lastSignalAt: null,
    lastEvalSummaryAt: null,
    lastSnapshotAt: null,
    snapshotAssetCount: 0,
    topRejected: [],
    flashCrashLineCount: 0,
    flashCrashVolatileBlockedCount: 0,
    flashCrashVolatileBlocked: [],
  }
  private evalWindow = this.createEvalWindow()
  private lastSummaryMinuteKey = ''
  private lastEvaluateAt = 0

  constructor(
    private onError: (error: string | null) => void,
    private onDetails: (details: WeatherShadowRuntimeDetails) => void,
  ) {}

  async start() {
    this.stopped = false
    this.loadVolatileBlockedMarkets()
    await this.discoverAndConnect()
    this.scheduleDiscovery()
    this.startStaleCheck()
    this.startSampler()
    this.startFlashTradeCapture()
    if (SWITCH_ENGINE_ENABLED) this.startPriceSnapshotter()
  }

  stop() {
    this.stopped = true
    if (this.discoveryTimer) clearTimeout(this.discoveryTimer)
    if (this.staleCheckTimer) clearInterval(this.staleCheckTimer)
    if (this.sampleTimer) clearInterval(this.sampleTimer)
    if (this.snapshotTimer) clearInterval(this.snapshotTimer)
    if (this.captureSyncTimer) clearInterval(this.captureSyncTimer)
    if (this.captureFlushTimer) clearInterval(this.captureFlushTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.trailingEvaluateTimer) clearTimeout(this.trailingEvaluateTimer)
    this.discoveryTimer = null
    this.staleCheckTimer = null
    this.sampleTimer = null
    this.snapshotTimer = null
    this.captureSyncTimer = null
    this.captureFlushTimer = null
    this.reconnectTimer = null
    this.trailingEvaluateTimer = null
    this.flushFlashTradeCaptureEvents()
    this.flushClobCaptureRawEvents()
    this.ws?.close()
    this.ws = null
    this.details.wsStatus = 'closed'
    this.publishDetails()
  }

  private createEvalWindow() {
    return {
      evaluatedPairCount: 0,
      trailingEvaluateCount: 0,
      armedPairCount: 0,
      missingLookbackCount: 0,
      belowScoreCount: 0,
      signalCount: 0,
      topRejected: [] as RejectedCandidate[],
      flashCrashLineCount: 0,
    }
  }

  private loadVolatileBlockedMarkets() {
    try {
      weatherShadowRepository.pruneExpiredFlashCrashVolatileMarkets()
      this.volatileBlocked.clear()
      const now = Date.now()
      for (const row of weatherShadowRepository.listActiveFlashCrashVolatileMarkets()) {
        const detectedAtMs = new Date(row.detected_at).getTime()
        if (!Number.isFinite(detectedAtMs)) continue
        const expiresAt = volatileExpiresAt(detectedAtMs)
        if (new Date(expiresAt).getTime() <= now) continue
        this.volatileBlocked.set(row.asset_id, {
          assetId: row.asset_id,
          city: row.city_name,
          eventSlug: row.event_slug,
          eventTitle: row.event_title,
          line: row.line_label,
          tempC: row.temp_c,
          yesAssetId: row.yes_asset_id,
          noAssetId: row.no_asset_id,
          windowStartAt: row.window_start_at,
          windowEndAt: row.window_end_at,
          lowBid: row.low_bid,
          highBid: row.high_bid,
          range: row.range,
          windowLabel: row.reason.startsWith('3m_') ? '3m' : '10m',
          detectedAt: row.detected_at,
          expiresAt,
        })
      }
    } catch (error) {
      console.error('[WEATHER-SHADOW] flash volatile restore failed', error)
    }
  }

  private publishDetails() {
    this.details.switchEngineEnabled = SWITCH_ENGINE_ENABLED
    this.details.armedPairCount = SWITCH_ENGINE_ENABLED ? this.armedPairs.size : 0
    this.refreshVolatileDetails()
    if (!SWITCH_ENGINE_ENABLED) {
      this.details.evaluatedPairCount = 0
      this.details.trailingEvaluateCount = 0
      this.details.armedPairCount = 0
      this.details.missingLookbackCount = 0
      this.details.belowScoreCount = 0
      this.details.topRejected = []
    }
    this.onDetails({ ...this.details, topRejected: [...this.details.topRejected] })
  }

  private refreshVolatileDetails() {
    const now = Date.now()
    for (const [assetId, item] of Array.from(this.volatileBlocked.entries())) {
      const detectedAtMs = new Date(item.detectedAt).getTime()
      const expiresAt = Number.isFinite(detectedAtMs) ? volatileExpiresAt(detectedAtMs) : item.expiresAt
      if (new Date(expiresAt).getTime() <= now) {
        this.volatileBlocked.delete(assetId)
        continue
      }
      item.expiresAt = expiresAt
    }
    const blocked = Array.from(this.volatileBlocked.values()).sort(
      (left, right) => new Date(right.detectedAt).getTime() - new Date(left.detectedAt).getTime(),
    )
    this.details.flashCrashVolatileBlockedCount = blocked.length
    this.details.flashCrashVolatileBlocked = blocked.map((item) => ({
      city: item.city,
      eventSlug: item.eventSlug,
      line: item.line,
      range: item.range,
      lowBid: item.lowBid,
      highBid: item.highBid,
      windowStartAt: item.windowStartAt,
      windowEndAt: item.windowEndAt,
      windowLabel: item.windowLabel,
      detectedAt: item.detectedAt,
      expiresAt: item.expiresAt,
    }))
  }

  private hasPendingEvaluations() {
    return this.dirtyLineKeys.size > 0 || (SWITCH_ENGINE_ENABLED && (this.dirtyPairKeys.size > 0 || this.armedPairs.size > 0))
  }

  private clearPendingWindowEvaluations() {
    this.dirtyLineKeys.clear()
    this.dirtyPairKeys.clear()
    if (this.trailingEvaluateTimer) {
      clearTimeout(this.trailingEvaluateTimer)
      this.trailingEvaluateTimer = null
    }
  }

  private scheduleDiscovery() {
    if (this.stopped) return
    if (this.discoveryTimer) clearTimeout(this.discoveryTimer)
    this.discoveryTimer = setTimeout(() => {
      this.discoverAndConnect().catch((error) => this.onError(error instanceof Error ? error.message : String(error)))
      this.scheduleDiscovery()
    }, DISCOVERY_INTERVAL_MS)
  }

  private startStaleCheck() {
    if (this.staleCheckTimer) clearInterval(this.staleCheckTimer)
    this.staleCheckTimer = setInterval(() => {
      if (this.stopped || this.details.wsStatus !== 'open') return
      const lastMessageMs = this.details.lastWsMessageAt ? new Date(this.details.lastWsMessageAt).getTime() : 0
      if (lastMessageMs && Date.now() - lastMessageMs < WS_STALE_MS) return
      this.onError(`Polymarket market WebSocket stale: no message for ${Math.round(WS_STALE_MS / 1000)}s`)
      this.connectWs(this.assetIds())
    }, Math.max(10_000, Math.floor(WS_STALE_MS / 2)))
  }

  private startSampler() {
    if (this.sampleTimer) clearInterval(this.sampleTimer)
    this.sampleTimer = setInterval(() => {
      if (this.stopped) return
      for (const assetId of this.assetIds()) {
        this.record(assetId, { force: true, markDirty: false })
      }
      if (SWITCH_ENGINE_ENABLED) this.pruneArmedPairs()
      if (this.hasAnyCitySignalWindow() && this.hasPendingEvaluations()) this.evaluateSignalsThrottled()
    }, SAMPLE_INTERVAL_MS)
  }

  private startPriceSnapshotter() {
    if (this.snapshotTimer) clearInterval(this.snapshotTimer)
    this.snapshotTimer = setInterval(() => {
      if (this.stopped) return
      this.writePriceSnapshots()
    }, PRICE_SNAPSHOT_INTERVAL_MS)
    this.writePriceSnapshots()
  }

  private startFlashTradeCapture() {
    if (this.captureSyncTimer) clearInterval(this.captureSyncTimer)
    if (this.captureFlushTimer) clearInterval(this.captureFlushTimer)
    this.syncFlashTradeCaptureSessions()
    this.captureSyncTimer = setInterval(() => {
      if (this.stopped) return
      this.syncFlashTradeCaptureSessions()
    }, FLASH_TRADE_CAPTURE_SYNC_INTERVAL_MS)
    this.captureFlushTimer = setInterval(() => {
      if (this.stopped) return
      this.flushFlashTradeCaptureEvents()
      this.flushClobCaptureRawEvents()
    }, FLASH_TRADE_CAPTURE_FLUSH_INTERVAL_MS)
  }

  private syncFlashTradeCaptureSessions() {
    try {
      const sessions = weatherShadowRepository.listRunningFlashTradeCaptureSessions()
      this.captureSessions.clear()
      this.captureByAssetId.clear()
      sessions.forEach((session) => {
        const item = {
          id: session.id,
          yesAssetId: session.yes_asset_id,
          noAssetId: session.no_asset_id,
        }
        this.captureSessions.set(item.id, item)
        this.addCaptureAssetIndex(item.yesAssetId, item.id)
        this.addCaptureAssetIndex(item.noAssetId, item.id)
      })
    } catch (error) {
      console.error('[WEATHER-SHADOW] flash trade capture sync failed', error)
    }
  }

  private addCaptureAssetIndex(assetId: string, sessionId: number) {
    let sessions = this.captureByAssetId.get(assetId)
    if (!sessions) {
      sessions = new Set()
      this.captureByAssetId.set(assetId, sessions)
    }
    sessions.add(sessionId)
  }

  private captureTradeEvent(assetId: string, record: Record<string, unknown>, price: number, size: number, side: 'BUY' | 'SELL') {
    const sessionIds = this.captureByAssetId.get(assetId)
    if (!sessionIds?.size) return
    const tradeTimestamp = new Date(toTimestampMs(record.timestamp)).toISOString()
    const receivedAt = new Date().toISOString()
    sessionIds.forEach((sessionId) => {
      const session = this.captureSessions.get(sessionId)
      if (!session) return
      this.captureQueue.push({
        sessionId,
        assetId,
        tokenSide: assetId === session.yesAssetId ? 'YES' : 'NO',
        tradeSide: side,
        price,
        size,
        notional: price * size,
        tradeTimestamp,
        receivedAt,
        raw: record,
      })
    })
  }

  private captureClobRawEvent(assetId: string, eventType: string, record: Record<string, unknown>, receivedAt = new Date().toISOString()) {
    const sessionIds = this.captureByAssetId.get(assetId)
    if (!sessionIds?.size) return
    const eventTimestamp = record.timestamp == null ? null : new Date(toTimestampMs(record.timestamp)).toISOString()
    sessionIds.forEach((sessionId) => {
      const session = this.captureSessions.get(sessionId)
      if (!session) return
      this.clobCaptureQueue.push({
        sessionId,
        eventType,
        assetId,
        tokenSide: assetId === session.yesAssetId ? 'YES' : 'NO',
        eventTimestamp,
        receivedAt,
        raw: record,
      })
    })
  }

  private flushFlashTradeCaptureEvents() {
    if (!this.captureQueue.length) return
    const batch = this.captureQueue.splice(0, this.captureQueue.length)
    try {
      weatherShadowRepository.createFlashTradeCaptureEvents(batch)
    } catch (error) {
      this.captureQueue.unshift(...batch)
      console.error('[WEATHER-SHADOW] flash trade capture flush failed', error)
    }
  }

  private flushClobCaptureRawEvents() {
    if (!this.clobCaptureQueue.length) return
    const batch = this.clobCaptureQueue.splice(0, this.clobCaptureQueue.length)
    try {
      weatherShadowRepository.createClobCaptureRawEvents(batch)
    } catch (error) {
      this.clobCaptureQueue.unshift(...batch)
      console.error('[WEATHER-SHADOW] CLOB capture raw event flush failed', error)
    }
  }

  private async discoverAndConnect() {
    const groups = await this.discoverGroups()
    this.groups = groups
    this.pairs = SWITCH_ENGINE_ENABLED ? this.buildPairs(groups) : []
    this.rebuildPairIndexes()
    const assetIds = this.assetIds()
    this.pruneUnsubscribedStates(assetIds)
    this.details.lastDiscoveryAt = new Date().toISOString()
    this.details.discoveredGroupCount = groups.length
    this.details.subscribedAssetCount = assetIds.length
    this.publishDetails()
    const assetKey = assetIds.join(',')
    if (!assetIds.length) {
      this.onError('No weather shadow asset ids discovered')
      return
    }
    this.onError(null)
    if (assetKey !== this.lastAssetKey || !this.ws) {
      this.lastAssetKey = assetKey
      this.connectWs(assetIds)
    }
  }

  private async discoverGroups() {
    const cities = weatherCityRepository
      .listActive()
      .map(mapWeatherCity)
      .filter((city) => cityMatchesRegions(city, this.regions))
    const localActiveCities = cities.filter((city) => isWithinLocalActiveHours(city))
    const activeHourCities = LOCAL_ACTIVE_HOURS_ENABLED ? localActiveCities : cities
    const skippedInactiveLocalTimeCities = cities
      .filter((city) => !isWithinLocalActiveHours(city))
      .map((city) => city.nameEn)
    const groups: ShadowGroup[] = []
    this.details.discoveredCityCount = cities.length
    this.details.localActiveHoursEnabled = LOCAL_ACTIVE_HOURS_ENABLED
    this.details.skippedInactiveLocalTimeCityCount = skippedInactiveLocalTimeCities.length
    this.details.skippedInactiveLocalTimeCities = LOCAL_ACTIVE_HOURS_ENABLED ? skippedInactiveLocalTimeCities : []

    for (const city of activeHourCities) {
      const slugDate = cityDateSlug(city)
      const slug = eventSlug(city.nameEn, slugDate)
      try {
        const event = await fetchEventBySlug(slug)
        if (!event?.id) continue
        const lines = (event.markets ?? [])
          .map(extractLine)
          .filter((line): line is ShadowLine => Boolean(line))
          .sort((left, right) => left.tempC - right.tempC)
        if (lines.length < 2) continue
        groups.push({
          city,
          eventId: event.id,
          eventSlug: slug,
          eventTitle: event.title ?? slug,
          lines,
        })
      } catch (error) {
        this.onError(`Discovery failed for ${city.nameEn}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    console.log('[WEATHER-SHADOW] discovered groups', {
      cities: cities.length,
      skippedInactiveLocalTimeCities: this.details.skippedInactiveLocalTimeCityCount,
      groups: groups.length,
      pairs: SWITCH_ENGINE_ENABLED ? this.buildPairs(groups).length : 0,
      switchEngineEnabled: SWITCH_ENGINE_ENABLED,
      assets: groups.flatMap((group) => group.lines.flatMap((line) => [line.yesAssetId, line.noAssetId])).length,
      regions: this.regions,
    })

    return groups
  }

  private assetIds() {
    return Array.from(new Set(this.groups.flatMap((group) => group.lines.flatMap((line) => [line.yesAssetId, line.noAssetId])))).sort()
  }

  private pruneUnsubscribedStates(assetIds: string[]) {
    const active = new Set(assetIds)
    for (const assetId of Array.from(this.states.keys())) {
      if (!active.has(assetId)) this.states.delete(assetId)
    }
    if (SWITCH_ENGINE_ENABLED) {
      const activePairs = new Set(this.pairs.map((pair) => pair.key))
      for (const pairKey of Array.from(this.armedPairs.keys())) {
        if (!activePairs.has(pairKey)) this.armedPairs.delete(pairKey)
      }
    } else {
      this.armedPairs.clear()
      this.dirtyPairKeys.clear()
    }
    const activeLines = new Set(this.groups.flatMap((group) => group.lines.map((line) => `${group.eventId}:${line.marketId}`)))
    for (const lineKey of Array.from(this.dirtyLineKeys)) {
      if (!activeLines.has(lineKey)) this.dirtyLineKeys.delete(lineKey)
    }
  }

  private buildPairs(groups: ShadowGroup[]) {
    const pairs: ShadowPair[] = []
    for (const group of groups) {
      for (let index = 0; index < group.lines.length - 1; index += 1) {
        const oldLine = group.lines[index]
        const newLine = group.lines[index + 1]
        if (!Number.isFinite(oldLine.tempC) || !Number.isFinite(newLine.tempC)) continue
        pairs.push({
          key: `${group.eventId}:${oldLine.marketId}:${newLine.marketId}`,
          group,
          oldLine,
          newLine,
        })
      }
    }
    return pairs
  }

  private rebuildPairIndexes() {
    this.pairByKey = new Map(this.pairs.map((pair) => [pair.key, pair]))
    this.lineByKey = new Map()
    this.lineByYesAssetId = new Map()
    this.yesAssetIds = new Set()
    this.assetToPairKeys = new Map()
    this.assetToLineKeys = new Map()
    this.groups.forEach((group) => {
      group.lines.forEach((line) => {
        const lineKey = `${group.eventId}:${line.marketId}`
        this.lineByKey.set(lineKey, { group, line })
        this.lineByYesAssetId.set(line.yesAssetId, { group, line })
        this.yesAssetIds.add(line.yesAssetId)
        ;[line.yesAssetId, line.noAssetId].forEach((assetId) => {
          const current = this.assetToLineKeys.get(assetId) ?? new Set<string>()
          current.add(lineKey)
          this.assetToLineKeys.set(assetId, current)
        })
      })
    })
    this.pairs.forEach((pair) => {
      const assetIds = [pair.oldLine.yesAssetId, pair.oldLine.noAssetId, pair.newLine.yesAssetId, pair.newLine.noAssetId]
      assetIds.forEach((assetId) => {
        const current = this.assetToPairKeys.get(assetId) ?? new Set<string>()
        current.add(pair.key)
        this.assetToPairKeys.set(assetId, current)
      })
    })
  }

  private markDirty(assetId: string) {
    if (SWITCH_ENGINE_ENABLED) {
      const pairKeys = this.assetToPairKeys.get(assetId)
      pairKeys?.forEach((pairKey) => this.dirtyPairKeys.add(pairKey))
    }
    const lineKeys = this.assetToLineKeys.get(assetId)
    lineKeys?.forEach((lineKey) => this.dirtyLineKeys.add(lineKey))
  }

  private connectWs(assetIds: string[]) {
    this.ws?.close()
    const socket = new WebSocket(CLOB_MARKET_WS)
    this.ws = socket
    this.details.wsStatus = 'connecting'
    this.publishDetails()

    socket.on('open', () => {
      if (this.ws !== socket || this.stopped) return
      this.details.wsStatus = 'open'
      this.details.lastWsOpenAt = new Date().toISOString()
      this.details.subscribedAssetCount = assetIds.length
      this.publishDetails()
      socket.send(JSON.stringify({ assets_ids: assetIds, type: 'market', custom_feature_enabled: true }))
      this.onError(null)
      console.log('[WEATHER-SHADOW] websocket subscribed', { assets: assetIds.length })
    })

    socket.on('message', (data) => {
      if (this.ws !== socket || this.stopped) return
      this.details.lastWsMessageAt = new Date().toISOString()
      this.details.wsMessageCount += 1
      this.handleWsMessage(data.toString())
      this.evaluateSignalsThrottled()
    })

    socket.on('error', () => {
      if (this.ws !== socket || this.stopped) return
      this.details.wsStatus = 'error'
      this.publishDetails()
      this.onError('Polymarket market WebSocket error')
    })

    socket.on('close', (code, reason) => {
      if (this.ws !== socket || this.stopped) return
      this.details.wsStatus = 'closed'
      this.publishDetails()
      this.onError(reason.toString() || `Polymarket market WebSocket closed (${code})`)
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
      this.reconnectTimer = setTimeout(() => this.connectWs(this.assetIds()), 5000)
    })
  }

  private state(assetId: string) {
    let state = this.states.get(assetId)
    if (!state) {
      state = {
        assetId,
        bestBid: null,
        bestAsk: null,
        lastTradePrice: null,
        lastRecordedBid: null,
        lastRecordedAsk: null,
        lastRecordedTradePrice: null,
        samples: [],
        longBidSamples: [],
        lastLongBidSampleAt: null,
        lastLongBidSampleBid: null,
        trades: [],
      }
      this.states.set(assetId, state)
    }
    return state
  }

  private record(assetId: string, options: { force?: boolean; markDirty?: boolean } = {}) {
    const state = this.states.get(assetId)
    if (!state) return
    const price = getCurrentPrice(state)
    if (price == null) return
    const now = Date.now()
    const last = state.samples[state.samples.length - 1]
    const priceChanged = !last || Math.abs(last.p - price) >= 0.001
    const quoteChanged =
      state.bestBid !== state.lastRecordedBid ||
      state.bestAsk !== state.lastRecordedAsk ||
      state.lastTradePrice !== state.lastRecordedTradePrice
    this.recordVolatileMidSample(assetId, state, now)
    if (options.force || priceChanged || quoteChanged) {
      state.samples.push({
        t: now,
        p: price,
        bid: state.bestBid,
        ask: state.bestAsk,
        trade: state.lastTradePrice,
      })
    }
    if (options.markDirty !== false && quoteChanged) this.markDirty(assetId)
    state.lastRecordedBid = state.bestBid
    state.lastRecordedAsk = state.bestAsk
    state.lastRecordedTradePrice = state.lastTradePrice
    const cutoff = now - HISTORY_MS
    while (state.samples.length && state.samples[0]?.t < cutoff) state.samples.shift()
    const tradeCutoff = now - TRADE_HISTORY_MS
    while (state.trades.length && state.trades[0]?.t < tradeCutoff) state.trades.shift()
  }

  private recordVolatileMidSample(assetId: string, state: AssetState, now: number) {
    if (!this.yesAssetIds.has(assetId) || state.bestBid == null || state.bestAsk == null) return
    const mid = (state.bestBid + state.bestAsk) / 2
    const shouldSample =
      state.lastLongBidSampleAt == null ||
      now - state.lastLongBidSampleAt >= FLASH_CRASH_VOLATILE_SAMPLE_INTERVAL_MS ||
      state.lastLongBidSampleBid == null ||
      Math.abs(mid - state.lastLongBidSampleBid) >= FLASH_CRASH_VOLATILE_MIN_BID_STEP
    if (!shouldSample) return

    state.longBidSamples.push({ t: now, bid: mid })
    state.lastLongBidSampleAt = now
    state.lastLongBidSampleBid = mid

    const historyCutoff = now - FLASH_CRASH_VOLATILE_HISTORY_MS
    while (state.longBidSamples.length && state.longBidSamples[0]?.t < historyCutoff) state.longBidSamples.shift()
    this.maybeBlockVolatileMarket(assetId, state, now)
  }

  private maybeBlockVolatileMarket(assetId: string, state: AssetState, now: number) {
    const existingBlocked = this.volatileBlocked.get(assetId)
    const meta = this.lineByYesAssetId.get(assetId)
    if (!meta) return
    const matchedRule = [
      { label: '3m', windowMs: FLASH_CRASH_VOLATILE_FAST_WINDOW_MS, minRange: FLASH_CRASH_VOLATILE_FAST_MIN_RANGE },
      { label: '10m', windowMs: FLASH_CRASH_VOLATILE_WINDOW_MS, minRange: FLASH_CRASH_VOLATILE_MIN_RANGE },
    ]
      .map((rule) => {
        const bestRise = this.findBestVolatileRise(state.longBidSamples, now - rule.windowMs)
        return bestRise && bestRise.range >= rule.minRange ? { ...rule, ...bestRise } : null
      })
      .find((item): item is { label: string; windowMs: number; minRange: number; low: { t: number; bid: number }; high: { t: number; bid: number }; range: number } => Boolean(item))
    if (!matchedRule) return

    const { low, high, range } = matchedRule
    const windowStartMs = Math.min(low.t, high.t)
    const windowEndMs = Math.max(low.t, high.t)
    const existingWindowEndMs = existingBlocked ? Date.parse(existingBlocked.windowEndAt) : NaN
    if (existingBlocked && Number.isFinite(existingWindowEndMs) && windowEndMs <= existingWindowEndMs) return

    const detectedAt = new Date(now).toISOString()
    const expiresAt = volatileExpiresAt(now)
    const blocked: FlashCrashVolatileBlocked = {
      assetId,
      city: meta.group.city.nameEn,
      eventSlug: meta.group.eventSlug,
      eventTitle: meta.group.eventTitle,
      line: meta.line.label,
      tempC: meta.line.tempC,
      yesAssetId: meta.line.yesAssetId,
      noAssetId: meta.line.noAssetId,
      windowStartAt: new Date(windowStartMs).toISOString(),
      windowEndAt: new Date(windowEndMs).toISOString(),
      lowBid: low.bid,
      highBid: high.bid,
      range,
      windowLabel: matchedRule.label,
      detectedAt,
      expiresAt,
    }
    this.volatileBlocked.set(assetId, blocked)
    weatherShadowRepository.upsertFlashCrashVolatileMarket({
      assetId,
      cityName: blocked.city,
      eventSlug: blocked.eventSlug,
      eventTitle: blocked.eventTitle,
      lineLabel: blocked.line,
      tempC: blocked.tempC,
      yesAssetId: blocked.yesAssetId,
      noAssetId: blocked.noAssetId,
      windowStartAt: blocked.windowStartAt,
      windowEndAt: blocked.windowEndAt,
      lowBid: blocked.lowBid,
      highBid: blocked.highBid,
      range: blocked.range,
      detectedAt,
      expiresAt,
      reason: `${matchedRule.label}_yes_mid_rise=${range.toFixed(2)} low=${low.bid.toFixed(2)} high=${high.bid.toFixed(2)} threshold=${matchedRule.minRange.toFixed(2)}`,
    })
    console.log('[WEATHER-SHADOW] flash volatile market blocked', {
      city: blocked.city,
      line: blocked.line,
      window: matchedRule.label,
      range,
      low: low.bid,
      high: high.bid,
      detectedAt,
      expiresAt,
    })
    this.publishDetails()
  }

  private writePriceSnapshots() {
    const sampledAt = new Date().toISOString()
    const rows = this.groups.flatMap((group) =>
      group.lines.flatMap((line) => {
        const yesState = this.states.get(line.yesAssetId)
        const noState = this.states.get(line.noAssetId)
        const yesPrice = getCurrentPrice(yesState)
        const noPrice = getCurrentPrice(noState)
        return [
          yesPrice == null
            ? null
            : {
                assetId: line.yesAssetId,
                eventSlug: group.eventSlug,
                lineLabel: line.label,
                side: 'YES' as const,
                bid: yesState?.bestBid ?? null,
                ask: yesState?.bestAsk ?? null,
                price: yesPrice,
                sampledAt,
              },
          noPrice == null
            ? null
            : {
                assetId: line.noAssetId,
                eventSlug: group.eventSlug,
                lineLabel: line.label,
                side: 'NO' as const,
                bid: noState?.bestBid ?? null,
                ask: noState?.bestAsk ?? null,
                price: noPrice,
                sampledAt,
              },
        ]
      }),
    ).filter((row): row is NonNullable<typeof row> => Boolean(row))
    const pruneBefore = new Date(Date.now() - PRICE_SNAPSHOT_RETENTION_MS).toISOString()
    const count = weatherShadowRepository.createPriceSnapshots(rows, { pruneBefore })
    this.details.lastSnapshotAt = sampledAt
    this.details.snapshotAssetCount = count
    this.publishDetails()
  }

  private handleWsMessage(raw: string) {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    const messages = Array.isArray(parsed) ? parsed : [parsed]
    messages.forEach((message) => {
      if (!message || typeof message !== 'object') return
      const record = message as Record<string, unknown>
      const eventType = String(record.event_type || record.type || '')

      if (eventType === 'book' || Array.isArray(record.bids) || Array.isArray(record.asks)) {
        const assetId = String(record.asset_id || record.assetId || '')
        if (!assetId) return
        this.captureClobRawEvent(assetId, eventType || 'book', record)
        const state = this.state(assetId)
        const bids = Array.isArray(record.bids) ? record.bids : []
        const asks = Array.isArray(record.asks) ? record.asks : []
        state.bestBid = this.extractBestPrice(bids, 'bid')
        state.bestAsk = this.extractBestPrice(asks, 'ask')
        this.record(assetId)
        return
      }

      if (eventType === 'price_change') {
        const changes = Array.isArray(record.price_changes) ? record.price_changes : Array.isArray(record.changes) ? record.changes : []
        changes.forEach((change) => {
          if (!change || typeof change !== 'object') return
          const next = change as Record<string, unknown>
          const assetId = String(next.asset_id || next.assetId || '')
          if (!assetId) return
          this.captureClobRawEvent(assetId, 'price_change', record)
          const state = this.state(assetId)
          const bestBid = toNumber(next.best_bid)
          const bestAsk = toNumber(next.best_ask)
          if (bestBid != null) state.bestBid = bestBid
          if (bestAsk != null) state.bestAsk = bestAsk
          this.record(assetId)
        })
        return
      }

      if (eventType === 'best_bid_ask') {
        const assetId = String(record.asset_id || record.assetId || '')
        if (!assetId) return
        this.captureClobRawEvent(assetId, 'best_bid_ask', record)
        const state = this.state(assetId)
        state.bestBid = toNumber(record.best_bid)
        state.bestAsk = toNumber(record.best_ask)
        this.record(assetId)
        return
      }

      if (eventType === 'last_trade_price' || eventType === 'trade') {
        const assetId = String(record.asset_id || record.assetId || '')
        if (!assetId) return
        this.captureClobRawEvent(assetId, eventType || 'last_trade_price', record)
        const state = this.state(assetId)
        const price = toNumber(record.price)
        const size = toNumber(record.size)
        const side = toTradeSide(record.side)
        if (price != null) state.lastTradePrice = price
        if (price != null && size != null && size > 0 && side) {
          state.trades.push({
            t: toTimestampMs(record.timestamp),
            price,
            size,
            side,
          })
          this.captureTradeEvent(assetId, record, price, size, side)
        }
        this.record(assetId)
      }
    })
  }

  private findBestVolatileRise(samples: Array<{ t: number; bid: number }>, cutoff: number) {
    const windowSamples: Array<{ t: number; bid: number }> = []
    for (let index = samples.length - 1; index >= 0; index -= 1) {
      const sample = samples[index]
      if (!sample || sample.t < cutoff) break
      windowSamples.push(sample)
    }
    if (windowSamples.length < 2) return null

    windowSamples.reverse()
    let priorLow = windowSamples[0] ?? null
    let bestRise: { low: { t: number; bid: number }; high: { t: number; bid: number }; range: number } | null = null
    for (const sample of windowSamples.slice(1)) {
      if (!priorLow) {
        priorLow = sample
        continue
      }
      const range = sample.bid - priorLow.bid
      if (range > 0 && (!bestRise || range > bestRise.range)) {
        bestRise = { low: priorLow, high: sample, range }
      }
      if (sample.bid < priorLow.bid) priorLow = sample
    }
    return bestRise
  }

  private extractBestPrice(levels: unknown[], side: 'bid' | 'ask') {
    const prices = levels
      .map((level) => {
        if (!level || typeof level !== 'object') return null
        return toNumber((level as Record<string, unknown>).price)
      })
      .filter((price): price is number => price != null)
    if (!prices.length) return null
    return side === 'bid' ? Math.max(...prices) : Math.min(...prices)
  }

  private lineState(line: ShadowLine): WeatherShadowLineState {
    const yesState = this.states.get(line.yesAssetId)
    const noState = this.states.get(line.noAssetId)
    return {
      label: line.label,
      tempC: line.tempC,
      marketId: line.marketId,
      yesAssetId: line.yesAssetId,
      noAssetId: line.noAssetId,
      yesBid: yesState?.bestBid ?? null,
      yesAsk: yesState?.bestAsk ?? null,
      yesPrice: getCurrentPrice(yesState),
      noBid: noState?.bestBid ?? null,
      noAsk: noState?.bestAsk ?? null,
      noPrice: getCurrentPrice(noState),
    }
  }

  private marketSnapshot(group: ShadowGroup, focusMarketId?: string) {
    return {
      sampledAt: new Date().toISOString(),
      eventId: group.eventId,
      eventSlug: group.eventSlug,
      eventTitle: group.eventTitle,
      cityName: group.city.nameEn,
      focusMarketId: focusMarketId ?? null,
      lines: group.lines.map((line) => {
        const state = this.lineState(line)
        return {
          label: line.label,
          tempC: line.tempC,
          marketId: line.marketId,
          yesAssetId: line.yesAssetId,
          noAssetId: line.noAssetId,
          yesBid: state.yesBid,
          yesAsk: state.yesAsk,
          yesPrice: state.yesPrice,
          noBid: state.noBid,
          noAsk: state.noAsk,
          noPrice: state.noPrice,
          isFocus: focusMarketId === line.marketId,
        }
      }),
    }
  }

  private marketSnapshotAt(group: ShadowGroup, focusMarketId: string | undefined, msAgo: number) {
    const sampledAt = new Date(Date.now() - msAgo).toISOString()
    return {
      sampledAt,
      eventId: group.eventId,
      eventSlug: group.eventSlug,
      eventTitle: group.eventTitle,
      cityName: group.city.nameEn,
      focusMarketId: focusMarketId ?? null,
      lookbackMs: msAgo,
      lines: group.lines.map((line) => {
        const yesSample = sampleAtOrBefore(this.states.get(line.yesAssetId), msAgo)
        const noSample = sampleAtOrBefore(this.states.get(line.noAssetId), msAgo)
        return {
          label: line.label,
          tempC: line.tempC,
          marketId: line.marketId,
          yesAssetId: line.yesAssetId,
          noAssetId: line.noAssetId,
          yesBid: yesSample?.bid ?? null,
          yesAsk: yesSample?.ask ?? null,
          yesPrice: yesSample?.p ?? null,
          noBid: noSample?.bid ?? null,
          noAsk: noSample?.ask ?? null,
          noPrice: noSample?.p ?? null,
          isFocus: focusMarketId === line.marketId,
        }
      }),
    }
  }

  private flashWindowFrame(
    windowSeconds: 3 | 5 | 10 | 15 | 20,
    line: ShadowLine,
    lookbackMs: number,
  ): FlashWindowFrame {
    const currentLine = this.lineState(line)
    const yesLookback = sampleAtOrBefore(this.states.get(line.yesAssetId), lookbackMs)
    const noLookback = sampleAtOrBefore(this.states.get(line.noAssetId), lookbackMs)
    return {
      windowSeconds,
      current: {
        yesBid: currentLine.yesBid,
        yesAsk: currentLine.yesAsk,
        noBid: currentLine.noBid,
        noAsk: currentLine.noAsk,
      },
      lookback: {
        yesBid: yesLookback?.bid ?? null,
        yesAsk: yesLookback?.ask ?? null,
        noBid: noLookback?.bid ?? null,
        noAsk: noLookback?.ask ?? null,
      },
      rollingNoMidRise: windowSeconds === 3 ? this.rollingNoMidRise(line.noAssetId, lookbackMs) : null,
    }
  }

  private rollingNoMidRise(assetId: string, lookbackMs: number) {
    const state = this.states.get(assetId)
    if (!state) return null
    const cutoff = Date.now() - lookbackMs
    let priorLow: { t: number; mid: number } | null = null
    let bestRise: { low: { t: number; mid: number }; high: { t: number; mid: number }; rise: number } | null = null
    for (const sample of state.samples) {
      if (sample.t < cutoff) continue
      if (sample.bid == null || sample.ask == null) continue
      const mid = (sample.bid + sample.ask) / 2
      const point = { t: sample.t, mid }
      if (!priorLow || mid < priorLow.mid) {
        priorLow = point
        continue
      }
      const rise = mid - priorLow.mid
      if (rise > 0 && (!bestRise || rise > bestRise.rise)) {
        bestRise = { low: priorLow, high: point, rise }
      }
    }
    if (!bestRise) return null
    return {
      from: bestRise.low.mid,
      now: bestRise.high.mid,
      rise: bestRise.rise,
      fromAt: new Date(bestRise.low.t).toISOString(),
      nowAt: new Date(bestRise.high.t).toISOString(),
    }
  }

  private hasAnyCitySignalWindow(now = new Date()) {
    return this.groups.some((group) => isCitySignalWindow(group.city, now))
  }

  private evaluateSignalsThrottled() {
    if (!this.hasAnyCitySignalWindow()) {
      this.clearPendingWindowEvaluations()
      return
    }
    const now = Date.now()
    const elapsed = now - this.lastEvaluateAt
    if (elapsed < EVALUATE_INTERVAL_MS) {
      if (!this.trailingEvaluateTimer && this.hasPendingEvaluations()) {
        this.trailingEvaluateTimer = setTimeout(() => {
          this.trailingEvaluateTimer = null
          if (this.stopped || !this.hasPendingEvaluations()) return
          this.lastEvaluateAt = Date.now()
          this.details.trailingEvaluateCount += 1
          this.evalWindow.trailingEvaluateCount += 1
          this.evaluateSignals()
        }, Math.max(1, EVALUATE_INTERVAL_MS - elapsed))
      }
      return
    }
    if (this.trailingEvaluateTimer) {
      clearTimeout(this.trailingEvaluateTimer)
      this.trailingEvaluateTimer = null
    }
    this.lastEvaluateAt = now
    this.evaluateSignals()
  }

  private evaluateSignals() {
    const minuteKey = new Date().toISOString().slice(0, 16)
    const now = new Date()
    if (!this.hasAnyCitySignalWindow(now)) {
      this.clearPendingWindowEvaluations()
      this.maybeLogEvalSummary(minuteKey)
      return
    }
    const dirtyLines = Array.from(this.dirtyLineKeys)
      .map((lineKey) => this.lineByKey.get(lineKey))
      .filter((item): item is { group: ShadowGroup; line: ShadowLine } => Boolean(item))
    const candidatePairKeys = SWITCH_ENGINE_ENABLED ? new Set([...Array.from(this.dirtyPairKeys), ...Array.from(this.armedPairs.keys())]) : new Set<string>()
    const dirtyPairs = SWITCH_ENGINE_ENABLED
      ? Array.from(candidatePairKeys)
          .map((pairKey) => this.pairByKey.get(pairKey))
          .filter((pair): pair is ShadowPair => Boolean(pair))
      : []
    this.dirtyPairKeys.clear()
    this.dirtyLineKeys.clear()
    if (!dirtyLines.length && !dirtyPairs.length) {
      this.maybeLogEvalSummary(minuteKey)
      return
    }

    for (const { group, line } of dirtyLines) {
      const lineKey = `${group.eventId}:${line.marketId}`
      const cityWindow = citySignalWindowState(group.city, now)
      if (!cityWindow.active) {
        continue
      }
      const isVolatileBlocked = this.volatileBlocked.has(line.yesAssetId)
      this.details.flashCrashLineCount = (this.details.flashCrashLineCount ?? 0) + 1
      this.evalWindow.flashCrashLineCount += 1
      const yesState = this.states.get(line.yesAssetId)
      const noState = this.states.get(line.noAssetId)
      const lineState = this.lineState(line)
      const lineIndex = group.lines.findIndex((item) => item.marketId === line.marketId)
      const effectiveLowestLineIndex = group.lines.findIndex((item) => {
        const noAsk = this.lineState(item).noAsk
        return noAsk != null && noAsk <= FLASH_CRASH_EFFECTIVE_LOWEST_MAX_NO_ASK
      })
      const effectiveLowestLine = effectiveLowestLineIndex >= 0 ? group.lines[effectiveLowestLineIndex] : null
      const isEffectiveLowestLine = effectiveLowestLine?.marketId === line.marketId
      const nextHigherLine = lineIndex >= 0 ? group.lines[lineIndex + 1] : undefined
      const nextHigherLineState = nextHigherLine ? this.lineState(nextHigherLine) : null
      const nextHigherYesBid = nextHigherLineState?.yesBid ?? null
      const nextHigherNoBid = nextHigherLineState?.noBid ?? null
      const nextHigherNoAsk = nextHigherLineState?.noAsk ?? null
      const nextHigherYesLead = nextHigherYesBid != null && lineState.yesBid != null ? nextHigherYesBid - lineState.yesBid : null

      const flashWindows = [
        { seconds: 3 as const, lookbackMs: FLASH_CRASH_FAST_MID_LOOKBACK_MS },
        { seconds: 5 as const, lookbackMs: FLASH_CRASH_BURST_LOOKBACK_MS },
        { seconds: 10 as const, lookbackMs: FLASH_CRASH_LOOKBACK_MS },
        { seconds: 15 as const, lookbackMs: FLASH_CRASH_MID_LOOKBACK_MS },
        { seconds: 20 as const, lookbackMs: FLASH_CRASH_LONG_LOOKBACK_MS },
      ]
      const activeFlashStrategies = [
        'bid_ask_amount_drop',
        'no_bid_ask_rise',
        ...(FLASH_CRASH_FAST_MID_ENABLED ? ['no_mid_fast_rise' as const] : []),
      ] as const satisfies readonly WeatherShadowFlashCrashStrategy[]
      for (const window of flashWindows) {
        if (isVolatileBlocked && !FLASH_STRATEGY_WINDOWS.no_mid_fast_rise.includes(window.seconds)) continue
        const frame = this.flashWindowFrame(window.seconds, line, window.lookbackMs)
        for (const strategy of activeFlashStrategies) {
          if (isVolatileBlocked && strategy !== 'no_mid_fast_rise') continue
          if (!FLASH_STRATEGY_WINDOWS[strategy].includes(window.seconds)) continue
          const flashSignalKey = `${lineKey}:flash_crash:${strategy}:${window.seconds}s`
          if (this.seenSignals.has(flashSignalKey)) continue

          const signal = evaluateWeatherShadowFlashCrashLine(
            {
              signalKey: lineKey,
              cityName: group.city.nameEn,
              cityId: group.city.dbId ?? group.city.id,
              eventId: group.eventId,
              eventSlug: group.eventSlug,
              eventTitle: group.eventTitle,
              line: lineState,
              frame,
              nextNoBid: nextHigherNoBid,
              isEffectiveLowestLine,
              windowSeconds: window.seconds,
              snapshot: {
                flashCrashLookbackMs: window.lookbackMs,
                flashCrashWindowSeconds: window.seconds,
                frame,
              },
            },
            FLASH_CRASH_SIGNAL_CONFIG,
            strategy,
          )
          if (!signal || this.seenSignals.has(signal.signalKey)) continue

          const triggeredAt = new Date().toISOString()
          const currentMarketSnapshot = this.marketSnapshot(group, line.marketId)
          const lookbackMarketSnapshot = this.marketSnapshotAt(group, line.marketId, window.lookbackMs)
          const alignedCurrentMarketSnapshot = {
            ...currentMarketSnapshot,
            lines: currentMarketSnapshot.lines.map((item) =>
              item.marketId === line.marketId
                ? {
                    ...item,
                    yesBid: frame.current.yesBid,
                    yesAsk: frame.current.yesAsk,
                    yesPrice: frame.current.yesBid,
                    noBid: frame.current.noBid,
                    noAsk: frame.current.noAsk,
                    noPrice: frame.current.noBid,
                  }
                : item,
            ),
          }
          const alignedLookbackMarketSnapshot = {
            ...lookbackMarketSnapshot,
            lines: lookbackMarketSnapshot.lines.map((item) =>
              item.marketId === line.marketId
                ? {
                    ...item,
                    yesBid: frame.lookback.yesBid,
                    yesAsk: frame.lookback.yesAsk,
                    yesPrice: frame.lookback.yesBid,
                    noBid: frame.lookback.noBid,
                    noAsk: frame.lookback.noAsk,
                    noPrice: frame.lookback.noBid,
                  }
                : item,
            ),
          }
          signal.snapshot = {
            line,
            lookbackMarketSnapshot: alignedLookbackMarketSnapshot,
            marketSnapshot: alignedCurrentMarketSnapshot,
            flashCrashCorrection: {
              lineIndex,
              lineCount: group.lines.length,
              effectiveLowestLineIndex,
              effectiveLowestLineLabel: effectiveLowestLine?.label ?? null,
              maxEffectiveNoAsk: FLASH_CRASH_EFFECTIVE_LOWEST_MAX_NO_ASK,
              isLowestLine: isEffectiveLowestLine,
              nextHigherLineLabel: nextHigherLine?.label ?? null,
              nextHigherYesBid,
              nextHigherNoBid,
              nextHigherNoAsk,
              nextHigherYesLead,
            },
            flashCrashLookbackMs: window.lookbackMs,
            flashCrashWindowSeconds: window.seconds,
            yesLookback: frame.lookback.yesBid,
            yesAskLookback: frame.lookback.yesAsk,
            noBidLookback: frame.lookback.noBid,
            noAskLookback: frame.lookback.noAsk,
            yesLookback5s: window.seconds === 5 ? frame.lookback.yesBid : null,
            yesLookback10s: window.seconds === 10 ? frame.lookback.yesBid : null,
            yesLookback20s: window.seconds === 20 ? frame.lookback.yesBid : null,
            yesSamples: yesState?.samples ?? [],
            noSamples: noState?.samples ?? [],
          }
          signal.triggeredAt = triggeredAt
          signal.reasons.push(`city_signal_window=live`)
          signal.reasons.push(`city_signal_airport_code=${cityWindow.airportCode ?? 'na'}`)
          signal.reasons.push(`city_signal_window_template=${cityWindow.template}`)
          signal.reasons.push(`city_signal_window_label=${cityWindow.windowLabel}`)
          signal.reasons.push(`city_signal_window_ranges=${cityWindow.windowRangesLabel}`)
          signal.reasons.push(`city_signal_report_minutes=${cityWindow.reportMinutes.join(',')}`)
          signal.reasons.push(`city_signal_active_report_minute=${cityWindow.activeReportMinute ?? 'na'}`)
          signal.reasons.push(`flash_line_index=${lineIndex}`)
          signal.reasons.push(`flash_line_count=${group.lines.length}`)
          signal.reasons.push(`flash_effective_lowest_line_index=${effectiveLowestLineIndex}`)
          signal.reasons.push(`flash_effective_lowest_line_label=${effectiveLowestLine?.label ?? 'na'}`)
          signal.reasons.push(`flash_effective_lowest_max_no_ask=${FLASH_CRASH_EFFECTIVE_LOWEST_MAX_NO_ASK.toFixed(2)}`)
          signal.reasons.push(`flash_is_lowest_line=${isEffectiveLowestLine ? 'true' : 'false'}`)
          signal.reasons.push(`flash_next_line_label=${nextHigherLine?.label ?? 'na'}`)
          signal.reasons.push(`flash_next_yes_bid=${nextHigherYesBid == null ? 'na' : nextHigherYesBid.toFixed(2)}`)
          signal.reasons.push(`flash_next_no_bid=${nextHigherNoBid == null ? 'na' : nextHigherNoBid.toFixed(2)}`)
          signal.reasons.push(`flash_next_no_ask=${nextHigherNoAsk == null ? 'na' : nextHigherNoAsk.toFixed(2)}`)
          signal.reasons.push(`flash_next_yes_lead=${nextHigherYesLead == null ? 'na' : nextHigherYesLead.toFixed(2)}`)
          signal.reasons.push(`flash_bid_ask_amount_min_drop_threshold=${FLASH_CRASH_SIGNAL_CONFIG.flashCrashBidAskAmountMinDrop.toFixed(2)}`)
          signal.reasons.push(`flash_no_bid_rise_threshold=${FLASH_CRASH_SIGNAL_CONFIG.flashCrashNoBidAskRiseMinBidRise.toFixed(2)}`)
          signal.reasons.push(`flash_no_ask_rise_threshold=${FLASH_CRASH_SIGNAL_CONFIG.flashCrashNoBidAskRiseMinAskRise.toFixed(2)}`)
          signal.reasons.push(`flash_no_mid_rise_threshold=${FLASH_CRASH_SIGNAL_CONFIG.flashCrashNoBidAskRiseMinMidRise.toFixed(2)}`)
          signal.reasons.push(`flash_fast_no_mid_rise_threshold=${FLASH_CRASH_SIGNAL_CONFIG.flashCrashFastNoMidRiseMin.toFixed(2)}`)
          this.seenSignals.add(signal.signalKey)
          executeWeatherShadowFlashCrashSignalFast(signal, (signalId) => {
            this.details.signalCount += 1
            this.details.lastSignalAt = triggeredAt
            this.evalWindow.signalCount += 1
            console.log('[WEATHER-SHADOW] flash crash signal', {
              signalId,
              city: group.city.nameEn,
              line: line.label,
              window: `${window.seconds}s`,
              strategy,
              yes: signal.oldYesNow,
              yesLookback: frame.lookback.yesBid,
              entry: signal.simulatedEntryPrice,
            })
            this.scheduleFlashTradeConfirmation(signalId, signal)
            this.scheduleFollowups(signalId, line, line, signal.simulatedEntryPrice)
          })
        }
      }
    }

    for (const pair of dirtyPairs) {
        const { group, oldLine, newLine } = pair
        const cityWindow = citySignalWindowState(group.city, now)
        if (!cityWindow.active) {
          continue
        }
        this.details.evaluatedPairCount += 1
        this.evalWindow.evaluatedPairCount += 1
        const signalKey = pair.key
        if (this.seenSignals.has(`${signalKey}:formal`)) continue

        const oldYesState = this.states.get(oldLine.yesAssetId)
        const oldNoState = this.states.get(oldLine.noAssetId)
        const newYesState = this.states.get(newLine.yesAssetId)
        const newNoState = this.states.get(newLine.noAssetId)
        const oldYesLookback = priceAtOrBefore(oldYesState, LOOKBACK_MS)
        const oldNoLookback = priceAtOrBefore(oldNoState, LOOKBACK_MS)
        const newYesLookback = priceAtOrBefore(newYesState, LOOKBACK_MS)
        const newNoLookback = priceAtOrBefore(newNoState, LOOKBACK_MS)
        const oldNoLookback15s = priceAtOrBefore(oldNoState, FAST_LOOKBACK_MS)
        const newYesLookback15s = priceAtOrBefore(newYesState, FAST_LOOKBACK_MS)
        const oldNoLookback5s = priceAtOrBefore(oldNoState, BURST_LOOKBACK_MS)
        const newYesLookback5s = priceAtOrBefore(newYesState, BURST_LOOKBACK_MS)
        const oldYesHistory = this.oldYesHistoryStats(oldLine.yesAssetId)
        const oldLineState = this.lineState(oldLine)
        const newLineState = this.lineState(newLine)
        if (oldYesLookback == null || oldNoLookback == null || newYesLookback == null) {
          this.details.missingLookbackCount += 1
          this.evalWindow.missingLookbackCount += 1
        }
        const normalSignal = evaluateWeatherShadowLinePair(
          {
            signalKey,
            cityName: group.city.nameEn,
            cityId: group.city.dbId ?? group.city.id,
            eventId: group.eventId,
            eventSlug: group.eventSlug,
            eventTitle: group.eventTitle,
            oldLine: oldLineState,
            newLine: newLineState,
            oldYesLookback,
            oldNoLookback,
            newYesLookback,
            newNoLookback,
            oldNoLookback15s,
            newYesLookback15s,
            oldNoLookback5s,
            newYesLookback5s,
            priorNewYesMax: maxSince(newYesState, PRIOR_LOOKBACK_MS),
            oldYesHistoryMedian30m: oldYesHistory.median,
            oldYesHistorySampleCount30m: oldYesHistory.sampleCount,
            crossAgeSeconds: null,
            snapshot: {
              oldLine,
              newLine,
              marketSnapshot: this.marketSnapshot(group, oldLine.marketId),
              oldYesHistory30m: oldYesHistory,
              oldNoLookback15s,
              newYesLookback15s,
              oldNoLookback5s,
              newYesLookback5s,
              oldYesSamples: oldYesState?.samples ?? [],
              oldNoSamples: oldNoState?.samples ?? [],
              newYesSamples: newYesState?.samples ?? [],
              newNoSamples: newNoState?.samples ?? [],
            },
          },
          defaultWeatherShadowSignalConfig,
        )
        const signal =
          normalSignal ??
          this.evaluateArmedPair(
            pair,
            oldLineState,
            newLineState,
            oldYesLookback,
            oldNoLookback,
            newYesLookback,
            newNoLookback,
            oldNoLookback15s,
            newYesLookback15s,
            oldNoLookback5s,
            newYesLookback5s,
            oldYesHistory,
          )

        if (!signal) {
          this.maybeArmPair(pair, oldLineState, newLineState, oldYesHistory)
          const rejected = this.scoreRejectedCandidate(group, oldLine, newLine, oldYesLookback, oldNoLookback, newYesLookback, oldNoLookback15s, newYesLookback15s, oldNoLookback5s, newYesLookback5s, oldYesHistory)
          if (rejected) {
            this.details.belowScoreCount += 1
            this.evalWindow.belowScoreCount += 1
            this.rememberRejected(rejected)
            if (rejected.passed >= 2) {
              weatherShadowRepository.createRejected({
                rejectedKey: `${signalKey}:rejected:${minuteKey}`,
                cityName: rejected.city,
                eventSlug: rejected.eventSlug,
                oldLineLabel: rejected.oldLine,
                newLineLabel: rejected.newLine,
                score: rejected.score,
                passed: rejected.passed,
                total: rejected.total,
                reasons: rejected.reasons,
                missing: rejected.missing,
                snapshot: {
                  oldLine: this.lineState(oldLine),
                  newLine: this.lineState(newLine),
                  oldYesLookback,
                  oldNoLookback,
                  newYesLookback,
                  newNoLookback,
                  oldNoLookback15s,
                  newYesLookback15s,
                  oldNoLookback5s,
                  newYesLookback5s,
                  oldYesHistory30m: oldYesHistory,
                },
              })
            }
          }
          continue
        }
        if (this.seenSignals.has(signal.signalKey)) continue
        signal.reasons.push(`city_signal_window=live`)
        signal.reasons.push(`city_signal_airport_code=${cityWindow.airportCode ?? 'na'}`)
        signal.reasons.push(`city_signal_window_template=${cityWindow.template}`)
        signal.reasons.push(`city_signal_window_label=${cityWindow.windowLabel}`)
        signal.reasons.push(`city_signal_window_ranges=${cityWindow.windowRangesLabel}`)
        signal.reasons.push(`city_signal_report_minutes=${cityWindow.reportMinutes.join(',')}`)
        signal.reasons.push(`city_signal_active_report_minute=${cityWindow.activeReportMinute ?? 'na'}`)
        const signalId = weatherShadowRepository.createSignal(signal)
        this.seenSignals.add(signalKey)
        this.seenSignals.add(signal.signalKey)
        this.armedPairs.delete(pair.key)
        if (signalId) {
          this.details.signalCount += 1
          this.details.lastSignalAt = new Date().toISOString()
          this.evalWindow.signalCount += 1
          console.log('[WEATHER-SHADOW] signal', {
            signalId,
            city: group.city.nameEn,
            oldLine: oldLine.label,
            newLine: newLine.label,
            score: signal.score,
            entry: signal.simulatedEntryPrice,
          })
          void executeWeatherShadowSignal(signalId, signal)
          this.scheduleFollowups(signalId, oldLine, newLine, signal.simulatedEntryPrice)
        }
    }

    this.maybeLogEvalSummary(minuteKey)
  }

  private oldYesHistoryStats(assetId: string) {
    const sinceIso = new Date(Date.now() - 30 * 60_000).toISOString()
    return weatherShadowRepository.getAssetHistoryStats(assetId, sinceIso)
  }

  private maybeLogEvalSummary(minuteKey: string) {
    if (minuteKey !== this.lastSummaryMinuteKey) {
      this.lastSummaryMinuteKey = minuteKey
      this.details.lastEvalSummaryAt = new Date().toISOString()
      this.details.topRejected = [...this.evalWindow.topRejected]
      console.log('[WEATHER-SHADOW] eval summary', JSON.stringify({
        groups: this.groups.length,
        configuredPairs: this.pairs.length,
        switchEngineEnabled: SWITCH_ENGINE_ENABLED,
        armedPairs: SWITCH_ENGINE_ENABLED ? this.armedPairs.size : 0,
        flashCrashLines: this.evalWindow.flashCrashLineCount,
        evaluatedPairs: SWITCH_ENGINE_ENABLED ? this.evalWindow.evaluatedPairCount : 0,
        trailingEvaluates: this.evalWindow.trailingEvaluateCount,
        missingLookback: SWITCH_ENGINE_ENABLED ? this.evalWindow.missingLookbackCount : 0,
        belowScore: SWITCH_ENGINE_ENABLED ? this.evalWindow.belowScoreCount : 0,
        signals: this.evalWindow.signalCount,
        topRejected: SWITCH_ENGINE_ENABLED ? this.evalWindow.topRejected : [],
      }, null, 2))
      this.evalWindow = this.createEvalWindow()
      this.publishDetails()
    }
  }

  private rememberRejected(candidate: RejectedCandidate) {
    const key = `${candidate.city}:${candidate.oldLine}:${candidate.newLine}`
    const existingIndex = this.evalWindow.topRejected.findIndex((item) => `${item.city}:${item.oldLine}:${item.newLine}` === key)
    if (existingIndex >= 0) {
      if (candidate.passed <= this.evalWindow.topRejected[existingIndex].passed) return
      this.evalWindow.topRejected.splice(existingIndex, 1)
    }
    this.evalWindow.topRejected.push(candidate)
    this.evalWindow.topRejected = this.evalWindow.topRejected
      .sort((left, right) => {
        const passedDelta = right.passed - left.passed
        if (passedDelta !== 0) return passedDelta
        return right.score - left.score
      })
      .slice(0, 5)
  }

  private flashTradeConfirmationTrades(assetId: string, tokenSide: 'YES' | 'NO', fromMs: number, toMs: number): FlashConfirmationTrade[] {
    const state = this.states.get(assetId)
    if (!state) return []
    return state.trades
      .filter((trade) => trade.t >= fromMs && trade.t <= toMs)
      .map((trade) => ({
        assetId,
        tokenSide,
        tradeSide: trade.side,
        price: trade.price,
        size: trade.size,
        notional: trade.price * trade.size,
        tradeTimestamp: new Date(trade.t).toISOString(),
      }))
      .sort((left, right) => new Date(left.tradeTimestamp).getTime() - new Date(right.tradeTimestamp).getTime())
  }

  private flashTradeConfirmationWindow(signal: WeatherShadowSignalInput, fromMs: number, toMs: number) {
    const trades = [
      ...this.flashTradeConfirmationTrades(signal.oldYesAssetId, 'YES', fromMs, toMs),
      ...this.flashTradeConfirmationTrades(signal.oldNoAssetId, 'NO', fromMs, toMs),
    ].sort((left, right) => new Date(left.tradeTimestamp).getTime() - new Date(right.tradeTimestamp).getTime())
    return {
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
      tradeCount: trades.length,
      notional: trades.reduce((sum, trade) => sum + trade.notional, 0),
      trades,
    }
  }

  private flashTradeConfirmationMatches(trades: FlashConfirmationTrade[], targetNoPrice: number | null) {
    return trades.filter((trade) => {
      if (trade.notional < FLASH_TRADE_CONFIRM_MIN_NOTIONAL) return false
      if (trade.tokenSide !== 'NO' || trade.tradeSide !== 'BUY' || targetNoPrice == null) return false
      return trade.price >= Math.max(0, targetNoPrice - FLASH_TRADE_CONFIRM_PRICE_BAND)
    })
  }

  private scheduleFlashTradeConfirmation(signalId: number, signal: WeatherShadowSignalInput) {
    const triggeredAtMs = signal.triggeredAt ? new Date(signal.triggeredAt).getTime() : Date.now()
    const signalAt = Number.isFinite(triggeredAtMs) ? triggeredAtMs : Date.now()
    const targetNoPrice = signal.oldNoNow
    const targetYesPrice = targetNoPrice == null ? null : Math.max(0, Math.min(1, 1 - targetNoPrice))
    const preWindow = this.flashTradeConfirmationWindow(signal, signalAt - FLASH_TRADE_CONFIRM_PRE_MS, signalAt)
    const preMatches = this.flashTradeConfirmationMatches(preWindow.trades, targetNoPrice)

    weatherShadowRepository.upsertFlashTradeConfirmation({
      signalId,
      status: preMatches.length ? 'confirmed' : 'pending',
      targetNoPrice,
      targetYesPrice,
      priceBand: FLASH_TRADE_CONFIRM_PRICE_BAND,
      minNotional: FLASH_TRADE_CONFIRM_MIN_NOTIONAL,
      preWindowJson: preWindow,
      postWindowJson: null,
      matchedTradesJson: preMatches,
      checkedAt: preMatches.length ? new Date().toISOString() : null,
    })

    const delayMs = Math.max(0, signalAt + FLASH_TRADE_CONFIRM_POST_MS - Date.now())
    setTimeout(() => {
      const postWindow = this.flashTradeConfirmationWindow(signal, signalAt, signalAt + FLASH_TRADE_CONFIRM_POST_MS)
      const allMatches = [
        ...preMatches,
        ...this.flashTradeConfirmationMatches(postWindow.trades, targetNoPrice),
      ]
      weatherShadowRepository.upsertFlashTradeConfirmation({
        signalId,
        status: allMatches.length ? 'confirmed' : 'unconfirmed',
        targetNoPrice,
        targetYesPrice,
        priceBand: FLASH_TRADE_CONFIRM_PRICE_BAND,
        minNotional: FLASH_TRADE_CONFIRM_MIN_NOTIONAL,
        preWindowJson: preWindow,
        postWindowJson: postWindow,
        matchedTradesJson: allMatches,
        checkedAt: new Date().toISOString(),
      })
    }, delayMs)
  }

  private pruneArmedPairs() {
    const cutoff = Date.now() - ARMED_TTL_MS
    for (const [pairKey, armed] of Array.from(this.armedPairs.entries())) {
      if (armed.armedAt < cutoff) this.armedPairs.delete(pairKey)
    }
    this.details.armedPairCount = this.armedPairs.size
  }

  private maybeArmPair(pair: ShadowPair, oldState: WeatherShadowLineState, newState: WeatherShadowLineState, oldYesHistory: { sampleCount: number; median: number | null }) {
    const cfg = defaultWeatherShadowSignalConfig
    const now = Date.now()
    const entry = oldState.noAsk ?? oldState.noPrice
    if (
      oldState.yesPrice == null ||
      oldState.noPrice == null ||
      newState.yesPrice == null ||
      entry == null ||
      entry > cfg.earlyMaxChasePrice ||
      oldYesHistory.sampleCount < cfg.minOldYesHistorySampleCount30m ||
      oldYesHistory.median == null ||
      oldYesHistory.median < cfg.minOldYesHistoryMedian30m
    ) {
      return
    }

    const existing = this.armedPairs.get(pair.key)
    if (existing && now - existing.armedAt <= ARMED_TTL_MS && existing.entry <= entry) return
    this.armedPairs.set(pair.key, {
      pairKey: pair.key,
      armedAt: now,
      oldYes: oldState.yesPrice,
      oldNo: oldState.noPrice,
      newYes: newState.yesPrice,
      entry,
      oldYesHistoryMedian30m: oldYesHistory.median,
      oldYesHistorySampleCount30m: oldYesHistory.sampleCount,
    })
    this.details.armedPairCount = this.armedPairs.size
  }

  private evaluateArmedPair(
    pair: ShadowPair,
    oldState: WeatherShadowLineState,
    newState: WeatherShadowLineState,
    oldYesLookback: number | null,
    oldNoLookback: number | null,
    newYesLookback: number | null,
    newNoLookback: number | null,
    oldNoLookback15s: number | null,
    newYesLookback15s: number | null,
    oldNoLookback5s: number | null,
    newYesLookback5s: number | null,
    oldYesHistory: { sampleCount: number; median: number | null },
  ) {
    const armed = this.armedPairs.get(pair.key)
    if (!armed || Date.now() - armed.armedAt > ARMED_TTL_MS) return null
    const cfg = defaultWeatherShadowSignalConfig
    const oldNoNow = oldState.noPrice
    const newYesNow = newState.yesPrice
    const oldYesNow = oldState.yesPrice
    const entry = oldState.noAsk ?? oldNoNow
    if (oldNoNow == null || newYesNow == null || oldYesNow == null || entry == null) return null
    const oldNoRiseFromArmed = oldNoNow - armed.oldNo
    const newYesRiseFromArmed = newYesNow - armed.newYes
    const oldYesFallFromArmed = armed.oldYes - oldYesNow
    const historyOk =
      oldYesHistory.sampleCount >= cfg.minOldYesHistorySampleCount30m &&
      oldYesHistory.median != null &&
      oldYesHistory.median >= cfg.minOldYesHistoryMedian30m
    const armedMomentum = oldNoRiseFromArmed > cfg.minOldNoRise || newYesRiseFromArmed > cfg.minNewYesRise
    if (
      !historyOk ||
      oldNoNow < cfg.minCurrentPrice ||
      newYesNow < cfg.minNewYesConfirmPrice ||
      !armedMomentum ||
      entry > cfg.maxChasePrice
    ) {
      return null
    }

    const { group, oldLine, newLine } = pair
    return {
      signalKey: `${pair.key}:formal`,
      cityName: group.city.nameEn,
      cityId: group.city.dbId ?? group.city.id,
      eventId: group.eventId,
      eventSlug: group.eventSlug,
      eventTitle: group.eventTitle,
      oldLineLabel: oldLine.label,
      newLineLabel: newLine.label,
      oldTempC: oldLine.tempC,
      newTempC: newLine.tempC,
      oldYesAssetId: oldLine.yesAssetId,
      oldNoAssetId: oldLine.noAssetId,
      newYesAssetId: newLine.yesAssetId,
      newNoAssetId: newLine.noAssetId,
      oldYesNow,
      oldNoNow,
      newYesNow,
      newNoNow: newState.noPrice,
      oldYesLookback,
      oldNoLookback,
      newYesLookback,
      newNoLookback,
      oldYesFall: oldYesFallFromArmed,
      oldNoRise: oldNoRiseFromArmed,
      newYesRise: newYesRiseFromArmed,
      crossAgeSeconds: Math.round((Date.now() - armed.armedAt) / 1000),
      oldYesHistoryMedian30m: oldYesHistory.median,
      oldYesHistorySampleCount30m: oldYesHistory.sampleCount,
      oldYesHistoryRequiredCount30m: cfg.minOldYesHistorySampleCount30m,
      wasPrepriced: false,
      wasFlatHigh: false,
      simulatedEntryPrice: entry,
      maxNotionalUsd: cfg.maxNotionalUsd,
      score: 100,
      reasons: [
        'signal_type=formal',
        'trigger_mode=armed',
        `armed_age=${Math.round((Date.now() - armed.armedAt) / 1000)}`,
        `old_no_current=${oldNoNow.toFixed(2)}`,
        `new_yes_confirm=${newYesNow.toFixed(2)} new_yes_rise=${newYesRiseFromArmed.toFixed(2)}`,
        `momentum_window=armed new_yes_rise=${newYesRiseFromArmed.toFixed(2)} old_no_rise=${oldNoRiseFromArmed.toFixed(2)}`,
        `entry=${entry.toFixed(2)}`,
        `old_yes_history_30m_median=${oldYesHistory.median?.toFixed(2) ?? 'na'} samples=${oldYesHistory.sampleCount}`,
      ],
      snapshot: {
        oldLine,
        newLine,
        marketSnapshot: this.marketSnapshot(group, oldLine.marketId),
        armed,
        oldYesHistory30m: oldYesHistory,
        oldNoLookback15s,
        newYesLookback15s,
        oldNoLookback5s,
        newYesLookback5s,
      },
    }
  }

  private scoreRejectedCandidate(
    group: ShadowGroup,
    oldLine: ShadowLine,
    newLine: ShadowLine,
    oldYesLookback: number | null,
    oldNoLookback: number | null,
    newYesLookback: number | null,
    oldNoLookback15s: number | null,
    newYesLookback15s: number | null,
    oldNoLookback5s: number | null,
    newYesLookback5s: number | null,
    oldYesHistory: { sampleCount: number; median: number | null },
  ): RejectedCandidate | null {
    const oldState = this.lineState(oldLine)
    const newState = this.lineState(newLine)
    const oldYesNow = oldState.yesPrice
    const oldNoNow = oldState.noPrice
    const newYesNow = newState.yesPrice
    const entry = oldState.noAsk ?? oldNoNow
    if (oldYesNow == null || oldNoNow == null || newYesNow == null || entry == null) return null

    const reasons: string[] = []
    const missing: string[] = []
    const cfg = defaultWeatherShadowSignalConfig
    const newYesRise = newYesLookback == null ? null : newYesNow - newYesLookback
    const oldNoRise = oldNoLookback == null ? null : oldNoNow - oldNoLookback
    const newYesRise15s = newYesLookback15s == null ? null : newYesNow - newYesLookback15s
    const oldNoRise15s = oldNoLookback15s == null ? null : oldNoNow - oldNoLookback15s
    const newYesRise5s = newYesLookback5s == null ? null : newYesNow - newYesLookback5s
    const oldNoRise5s = oldNoLookback5s == null ? null : oldNoNow - oldNoLookback5s
    const hasMomentumSample = [oldNoRise, newYesRise, oldNoRise15s, newYesRise15s, oldNoRise5s, newYesRise5s].some((value) => value != null)
    const formalMomentum =
      (oldNoRise5s != null && oldNoRise5s > cfg.minBurstRise) || (newYesRise5s != null && newYesRise5s > cfg.minBurstRise)
        ? { window: '5s', oldNoRise: oldNoRise5s, newYesRise: newYesRise5s }
        : (oldNoRise15s != null && oldNoRise15s > cfg.minFastRise) || (newYesRise15s != null && newYesRise15s > cfg.minFastRise)
          ? { window: '15s', oldNoRise: oldNoRise15s, newYesRise: newYesRise15s }
          : (oldNoRise != null && oldNoRise > cfg.minOldNoRise) || (newYesRise != null && newYesRise > cfg.minNewYesRise)
            ? { window: '35s', oldNoRise, newYesRise }
            : null
    if (!hasMomentumSample) return null
    if (oldNoNow >= cfg.minCurrentPrice) {
      reasons.push(`old_no_current=${oldNoNow.toFixed(2)}`)
    } else {
      missing.push(`old_no_below_${cfg.minCurrentPrice}`)
    }
    if (newYesNow >= cfg.minNewYesConfirmPrice && (newYesRise == null || newYesRise >= cfg.minNewYesConfirmRise)) {
      reasons.push(`new_yes_confirm=${newYesNow.toFixed(2)} new_yes_rise=${newYesRise?.toFixed(2) ?? 'na'}`)
    } else {
      if (newYesNow < cfg.minNewYesConfirmPrice) missing.push(`new_yes_confirm_below_${cfg.minNewYesConfirmPrice}`)
      if (newYesRise != null && newYesRise < cfg.minNewYesConfirmRise) missing.push(`new_yes_confirm_rise_low=${newYesRise.toFixed(2)}`)
    }
    if (formalMomentum) {
      reasons.push(`momentum_window=${formalMomentum.window} new_yes_rise=${formalMomentum.newYesRise?.toFixed(2) ?? 'na'} old_no_rise=${formalMomentum.oldNoRise?.toFixed(2) ?? 'na'}`)
    } else {
      missing.push(`momentum_low 5s_new=${newYesRise5s?.toFixed(2) ?? 'na'} 5s_old=${oldNoRise5s?.toFixed(2) ?? 'na'} 15s_new=${newYesRise15s?.toFixed(2) ?? 'na'} 15s_old=${oldNoRise15s?.toFixed(2) ?? 'na'} 35s_new=${newYesRise?.toFixed(2) ?? 'na'} 35s_old=${oldNoRise?.toFixed(2) ?? 'na'}`)
    }
    if (entry <= cfg.maxChasePrice) {
      reasons.push(`entry_under_cap=${entry.toFixed(2)}`)
    } else {
      missing.push(`entry_too_high=${entry.toFixed(2)}`)
    }
    if (oldYesHistory.sampleCount >= cfg.minOldYesHistorySampleCount30m && oldYesHistory.median != null && oldYesHistory.median >= cfg.minOldYesHistoryMedian30m) {
      reasons.push(`old_yes_history_30m_median=${oldYesHistory.median.toFixed(2)} samples=${oldYesHistory.sampleCount}`)
    } else {
      missing.push(`old_yes_history_low median=${oldYesHistory.median?.toFixed(2) ?? 'na'} samples=${oldYesHistory.sampleCount}`)
    }
    const total = 5
    let passed = 0
    if (oldNoNow >= cfg.minCurrentPrice) passed += 1
    if (newYesNow >= cfg.minNewYesConfirmPrice && (newYesRise == null || newYesRise >= cfg.minNewYesConfirmRise)) passed += 1
    if (formalMomentum) passed += 1
    if (entry <= cfg.maxChasePrice) passed += 1
    if (oldYesHistory.sampleCount >= cfg.minOldYesHistorySampleCount30m && oldYesHistory.median != null && oldYesHistory.median >= cfg.minOldYesHistoryMedian30m) passed += 1
    const score = Math.round((passed / total) * 100)

    return {
      city: group.city.nameEn,
      eventSlug: group.eventSlug,
      oldLine: oldLine.label,
      newLine: newLine.label,
      score,
      passed,
      total,
      reasons,
      missing,
    }
  }

  private scheduleFollowups(signalId: number, oldLine: ShadowLine, newLine: ShadowLine, entryPrice: number | null) {
    FOLLOWUP_SECONDS.forEach((seconds) => {
      setTimeout(() => {
        const oldYes = getCurrentPrice(this.states.get(oldLine.yesAssetId))
        const oldNo = getCurrentPrice(this.states.get(oldLine.noAssetId))
        const newYes = getCurrentPrice(this.states.get(newLine.yesAssetId))
        const newNo = getCurrentPrice(this.states.get(newLine.noAssetId))
        const exitBid = this.states.get(oldLine.noAssetId)?.bestBid ?? oldNo
        const paperPnl = entryPrice != null && exitBid != null ? exitBid - entryPrice : null
        weatherShadowRepository.addFollowup({
          signalId,
          secondsAfter: seconds,
          oldYesPrice: oldYes,
          oldNoPrice: oldNo,
          newYesPrice: newYes,
          newNoPrice: newNo,
          exitBidPrice: exitBid,
          paperPnl,
          snapshot: {
            oldLine,
            newLine,
            entryPrice,
            checkedAt: new Date().toISOString(),
          },
        })
      }, seconds * 1000)
    })
  }
}
