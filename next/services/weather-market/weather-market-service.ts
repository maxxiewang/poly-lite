import { weatherCityRepository, type WeatherCityWithTradingLogs } from '@/database/repositories/weather-city-repository'
import type { City } from '@/app/weatherlist/types'
import type {
  WeatherMarketAlertKind,
  WeatherMarketCitySnapshot,
  WeatherMarketOutcomeSnapshot,
  WeatherMarketSnapshot,
  WeatherMarketTradingSignalKind,
} from './types'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_BATCH_PRICE_HISTORY_API = 'https://clob.polymarket.com/batch-prices-history'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const MAX_HISTORY_POINTS = 720
const CHART_SAMPLE_MS = 60_000
const PRICE_HISTORY_LOOKBACK_MS = 36 * 60 * 60 * 1000
const PRICE_HISTORY_FIDELITY_MINUTES = 5
const LOCKED_PRICE_THRESHOLD = 0.95
const DEAD_PRICE_THRESHOLD = 0.05

type GammaMarket = {
  id?: string
  question?: string
  slug?: string
  groupItemTitle?: string
  outcomePrices?: string | unknown[]
  outcomes?: string | unknown[]
  clobTokenIds?: string | unknown[]
  conditionId?: string
  volume?: number | string
  volumeNum?: number
  liquidity?: number | string
  liquidityNum?: number
  active?: boolean
  closed?: boolean
  archived?: boolean
  acceptingOrders?: boolean
  updatedAt?: string
}

type GammaEvent = {
  id?: string
  slug?: string
  title?: string
  markets?: GammaMarket[]
}

type DiscoveredOutcome = {
  city: City
  eventId: string
  eventTitle: string
  eventSlug: string
  eventHref: string
  marketId: string
  conditionId: string | null
  assetId: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
  volume: number | null
  liquidity: number | null
  acceptingOrders: boolean
  active: boolean
  updatedAt: string | null
}

type RuntimeOutcome = DiscoveredOutcome & {
  bestBid: number | null
  bestAsk: number | null
  mid: number | null
  lastTradePrice: number | null
  lastWsAt: string | null
  firstSeenPrice: number | null
  history: Array<{ t: string; p: number }>
  tickHistory: Array<{ t: string; p: number }>
}

type RuntimeCity = {
  city: City
  eventFound: boolean
  eventId: string | null
  eventTitle: string | null
  eventSlug: string
  href: string
  status: 'active' | 'missing' | 'error'
  error: string | null
  assetIds: string[]
}

type PriceHistoryPoint = {
  t?: number | string
  p?: number | string
  timestamp?: number | string
  price?: number | string
}

type BatchPriceHistoryResponse = {
  history?: Record<string, PriceHistoryPoint[]> | Array<{ market?: string; asset_id?: string; history?: PriceHistoryPoint[] }>
}

type BucketInfo = {
  value: number
  kind: 'below' | 'exact' | 'above' | 'range'
}

type TradingSignalDraft = WeatherMarketSnapshot['tradingSignals'][number]
export type WeatherMarketRegion = 'asia' | 'europe' | 'americas' | 'other' | 'all'

const DEFAULT_REGIONS: WeatherMarketRegion[] = ['asia']
const REGION_ORDER: WeatherMarketRegion[] = ['asia', 'europe', 'americas', 'other']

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

function buildCityEventSlug(cityNameEn: string, dateSlug: string) {
  return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${dateSlug}`
}

export function normalizeWeatherMarketRegions(input?: string | string[] | null): WeatherMarketRegion[] {
  const rawItems = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',') : []
  const regions = rawItems
    .map((item) => item.trim().toLowerCase())
    .filter((item): item is WeatherMarketRegion => {
      return item === 'asia' || item === 'europe' || item === 'americas' || item === 'other' || item === 'all'
    })

  if (!regions.length) return DEFAULT_REGIONS
  if (regions.includes('all')) return ['all']
  const selected = REGION_ORDER.filter((region) => regions.includes(region))
  return selected.length ? selected : DEFAULT_REGIONS
}

function getRegionKey(regions: WeatherMarketRegion[]) {
  return regions.includes('all') ? 'all' : REGION_ORDER.filter((region) => regions.includes(region)).join(',')
}

function getCityRegion(city: City): WeatherMarketRegion {
  if (city.timezone.startsWith('Asia/')) return 'asia'
  if (city.timezone.startsWith('Europe/')) return 'europe'
  if (city.timezone.startsWith('America/')) return 'americas'
  return 'other'
}

function cityMatchesRegions(city: City, regions: WeatherMarketRegion[]) {
  if (regions.includes('all')) return true
  return regions.includes(getCityRegion(city))
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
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

function parseOutcomePrices(value: unknown) {
  const parsed = parseJsonArray(value)
  return {
    yesPrice: toNumber(parsed[0]),
    noPrice: toNumber(parsed[1]),
  }
}

function compactMarketLabel(market: GammaMarket) {
  const raw = market.groupItemTitle || market.question || 'Unknown'
  return raw
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function getCurrentPrice(outcome: RuntimeOutcome) {
  if (outcome.mid != null) return outcome.mid
  if (outcome.bestBid != null && outcome.bestAsk != null) return (outcome.bestBid + outcome.bestAsk) / 2
  if (outcome.lastTradePrice != null) return outcome.lastTradePrice
  if (outcome.yesPrice != null) return outcome.yesPrice
  if (outcome.bestAsk != null) return outcome.bestAsk
  return outcome.bestBid
}

function getChangeSince(history: RuntimeOutcome['history'], ms: number, current: number | null) {
  if (current == null) return null
  const cutoff = Date.now() - ms
  const point = [...history].reverse().find((item) => new Date(item.t).getTime() <= cutoff) ?? history[0]
  return point ? current - point.p : null
}

function trimRecentHistory(history: RuntimeOutcome['history'], ms: number) {
  const cutoff = Date.now() - ms
  return history.filter((item) => new Date(item.t).getTime() >= cutoff)
}

function formatPct(value: number | null) {
  if (value == null) return '--'
  return `${Math.round(value * 100)}%`
}

function normalizeHistoryPoint(point: PriceHistoryPoint): { t: string; p: number } | null {
  const rawTime = toNumber(point.t ?? point.timestamp)
  const price = toNumber(point.p ?? point.price)
  if (rawTime == null || price == null) return null
  const timeMs = rawTime > 10_000_000_000 ? rawTime : rawTime * 1000
  const time = new Date(timeMs)
  if (Number.isNaN(time.getTime())) return null
  return { t: time.toISOString(), p: price }
}

function mergeHistory(
  historical: RuntimeOutcome['history'],
  realtime: RuntimeOutcome['history'],
  currentPrice: number | null,
) {
  const byTime = new Map<string, { t: string; p: number }>()
  historical.forEach((point) => byTime.set(point.t, point))
  realtime.forEach((point) => byTime.set(point.t, point))
  if (currentPrice != null) {
    const now = new Date().toISOString()
    byTime.set(now, { t: now, p: currentPrice })
  }
  return Array.from(byTime.values())
    .filter((point) => Number.isFinite(point.p))
    .sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime())
    .slice(-MAX_HISTORY_POINTS)
}

function getHistoryForAsset(payload: BatchPriceHistoryResponse, assetId: string) {
  const history = payload.history
  if (!history) return []
  if (Array.isArray(history)) {
    return history.find((item) => item.market === assetId || item.asset_id === assetId)?.history ?? []
  }
  return history[assetId] ?? []
}

function parseBucketInfo(label: string): BucketInfo | null {
  const normalized = label.toLowerCase()
  const values = Array.from(normalized.matchAll(/-?\d+(?:\.\d+)?/g))
    .map((match) => Number(match[0]))
    .filter((value) => Number.isFinite(value))
  if (!values.length) return null
  if (normalized.includes('below') || normalized.includes('or less') || normalized.includes('or lower')) {
    return { value: values[0], kind: 'below' }
  }
  if (normalized.includes('above') || normalized.includes('or more') || normalized.includes('or higher')) {
    return { value: values[0], kind: 'above' }
  }
  if (values.length >= 2) {
    return { value: Math.max(...values), kind: 'range' }
  }
  return { value: values[0], kind: 'exact' }
}

function formatSignedPct(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  const sign = value > 0 ? '+' : ''
  return `${sign}${(value * 100).toFixed(1)}%`
}

function getSignalStyleKind(kind: WeatherMarketAlertKind): WeatherMarketTradingSignalKind | null {
  if (kind === 'surge') return 'surge'
  if (kind === 'drop') return 'drop'
  if (kind === 'unlock_95') return 'unlock_95'
  return null
}

function getAlertPriority(kind: WeatherMarketAlertKind) {
  if (kind === 'unlock_95') return 100
  if (kind === 'breakdown_70') return 90
  if (kind === 'drop') return 80
  if (kind === 'surge') return 70
  if (kind === 'breakout_70') return 60
  if (kind === 'wide_spread') return 20
  if (kind === 'locked_90') return 10
  return 0
}

function buildAlertTags(outcome: RuntimeOutcome, current: number | null, spread: number | null) {
  const tags: WeatherMarketAlertKind[] = []
  const change1m = getChangeSince(outcome.history, 60_000, current)
  const change5m = getChangeSince(outcome.history, 5 * 60_000, current)
  const previous = outcome.history.length >= 2 ? outcome.history[outcome.history.length - 2].p : outcome.firstSeenPrice

  if (change1m != null && change1m >= 0.08) tags.push('surge')
  if (change1m != null && change1m <= -0.08) tags.push('drop')
  if (previous != null && previous < 0.7 && current != null && current >= 0.7) tags.push('breakout_70')
  if (previous != null && previous >= 0.7 && current != null && current < 0.7) tags.push('breakdown_70')
  if (previous != null && previous >= LOCKED_PRICE_THRESHOLD && current != null && current < LOCKED_PRICE_THRESHOLD) tags.push('unlock_95')
  if (current != null && current >= 0.9) tags.push('locked_90')
  if (spread != null && spread >= 0.08) tags.push('wide_spread')
  if (!outcome.active || !outcome.acceptingOrders) tags.push('inactive')

  if (change5m != null && change5m >= 0.12 && !tags.includes('surge')) tags.push('surge')
  if (change5m != null && change5m <= -0.12 && !tags.includes('drop')) tags.push('drop')

  return tags
}

async function fetchEventBySlug(slug: string): Promise<GammaEvent | null> {
  const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
    cache: 'no-store',
    headers: { 'User-Agent': 'poly-lite-weather-market/0.1' },
  })
  if (!response.ok) throw new Error(`Gamma API returned ${response.status}`)

  const payload = (await response.json()) as GammaEvent[]
  return payload[0] ?? null
}

class WeatherMarketService {
  private discoveryStatus: WeatherMarketSnapshot['discoveryStatus'] = 'idle'
  private wsStatus: WeatherMarketSnapshot['wsStatus'] = 'idle'
  private wsError: string | null = null
  private dateSlug = getFormattedDateForUrl()
  private cities = new Map<number, RuntimeCity>()
  private outcomes = new Map<string, RuntimeOutcome>()
  private ws: WebSocket | null = null
  private discoveryPromise: Promise<void> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private lastConnectAssetKey = ''
  private activeRegions: WeatherMarketRegion[] = DEFAULT_REGIONS
  private activeRegionKey = getRegionKey(DEFAULT_REGIONS)

  async ensureStarted(options: { forceDiscover?: boolean; regions?: WeatherMarketRegion[] } = {}) {
    const nextRegions = normalizeWeatherMarketRegions(options.regions ?? this.activeRegions)
    const nextRegionKey = getRegionKey(nextRegions)
    if (nextRegionKey !== this.activeRegionKey) {
      this.activeRegions = nextRegions
      this.activeRegionKey = nextRegionKey
      options.forceDiscover = true
    }

    const nextDateSlug = getFormattedDateForUrl()
    if (nextDateSlug !== this.dateSlug) {
      this.dateSlug = nextDateSlug
      options.forceDiscover = true
    }

    if (options.forceDiscover || this.discoveryStatus === 'idle' || this.discoveryStatus === 'error') {
      await this.discover()
    }

    if (this.outcomes.size && this.wsStatus !== 'open' && this.wsStatus !== 'connecting') {
      this.connectWs()
    }
  }

  async discover() {
    if (this.discoveryPromise) return this.discoveryPromise

    this.discoveryPromise = this.runDiscovery().finally(() => {
      this.discoveryPromise = null
    })
    return this.discoveryPromise
  }

  getSnapshot(): WeatherMarketSnapshot {
    const tradingSignals: TradingSignalDraft[] = []
    const citySnapshots = Array.from(this.cities.values()).map((cityState) => {
      const allOutcomes = cityState.assetIds
        .map((assetId) => this.outcomes.get(assetId))
        .filter((outcome): outcome is RuntimeOutcome => Boolean(outcome))
        .map((outcome) => this.toOutcomeSnapshot(outcome))
        .sort((left, right) => (right.currentPrice ?? -1) - (left.currentPrice ?? -1))
      const displayableOutcomes = allOutcomes.filter((outcome) => {
        const price = outcome.currentPrice ?? outcome.yesPrice ?? 0
        return price > DEAD_PRICE_THRESHOLD && price < LOCKED_PRICE_THRESHOLD
      })
      const alertOutcomes = allOutcomes.filter((outcome) => {
        return outcome.alertTags.some((tag) => tag !== 'wide_spread' && tag !== 'locked_90')
      })
      const outcomes = Array.from(
        new Map([...displayableOutcomes, ...alertOutcomes].map((outcome) => [outcome.assetId, outcome])).values(),
      )

      const chartOutcomes = allOutcomes.slice(0, 3)
      const leader = allOutcomes[0] ?? null
      tradingSignals.push(...this.buildTradingSignals(cityState, allOutcomes))
      const stableCandidate = Boolean(leader?.currentPrice != null && leader.currentPrice >= 0.7 && leader.spread != null && leader.spread <= 0.05)
      const maxJumpScore = outcomes.reduce((max, outcome) => Math.max(max, outcome.jumpScore), 0)
      const updatedAt = outcomes
        .map((outcome) => outcome.lastWsAt || outcome.updatedAt)
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1) ?? null

      return {
        city: cityState.city,
        eventFound: cityState.eventFound,
        eventId: cityState.eventId,
        eventTitle: cityState.eventTitle,
        eventSlug: cityState.eventSlug,
        href: cityState.href,
        status: cityState.status,
        error: cityState.error,
        outcomes,
        chartOutcomes,
        leader,
        stableCandidate,
        maxJumpScore,
        updatedAt,
      } satisfies WeatherMarketCitySnapshot
    })

    const alerts = citySnapshots
      .flatMap((city) =>
        city.outcomes.flatMap((outcome) =>
          outcome.alertTags
            .filter((kind) => kind !== 'wide_spread' && kind !== 'locked_90')
            .map((kind) => ({
            id: `${city.city.id}-${outcome.assetId}-${kind}`,
            kind,
            cityName: city.city.nameEn,
            label: outcome.label,
            price: outcome.currentPrice,
            detail: this.describeAlert(kind, outcome),
            priority: getAlertPriority(kind),
            jumpScore: outcome.jumpScore,
            at: outcome.lastWsAt || outcome.updatedAt || new Date().toISOString(),
          })),
        ),
      )
      .sort((left, right) => {
        const priorityDelta = right.priority - left.priority
        if (priorityDelta !== 0) return priorityDelta
        const jumpDelta = right.jumpScore - left.jumpScore
        if (jumpDelta !== 0) return jumpDelta
        return right.at.localeCompare(left.at)
      })
      .slice(0, 80)
      .map(({ priority, jumpScore, ...alert }) => alert)

    const sortedTradingSignals = tradingSignals
      .sort((left, right) => {
        const priorityDelta = right.priority - left.priority
        if (priorityDelta !== 0) return priorityDelta
        return right.at.localeCompare(left.at)
      })
      .slice(0, 80)

    return {
      success: true,
      dateSlug: this.dateSlug,
      generatedAt: new Date().toISOString(),
      discoveryStatus: this.discoveryStatus,
      wsStatus: this.wsStatus,
      wsError: this.wsError,
      cityCount: citySnapshots.length,
      eventCount: citySnapshots.filter((city) => city.eventFound).length,
      outcomeCount: this.outcomes.size,
      stableCandidateCount: citySnapshots.filter((city) => city.stableCandidate).length,
      alertCount: alerts.length,
      cities: citySnapshots,
      tradingSignals: sortedTradingSignals,
      alerts,
    }
  }

  private buildTradingSignals(cityState: RuntimeCity, allOutcomes: WeatherMarketOutcomeSnapshot[]) {
    const signals: TradingSignalDraft[] = []
    const at = allOutcomes
      .map((outcome) => outcome.lastWsAt || outcome.updatedAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? new Date().toISOString()

    const bucketed = allOutcomes
      .map((outcome) => ({ outcome, bucket: parseBucketInfo(outcome.label) }))
      .filter((item): item is { outcome: WeatherMarketOutcomeSnapshot; bucket: BucketInfo } => {
        return Boolean(item.bucket && item.outcome.currentPrice != null)
      })
      .sort((left, right) => left.bucket.value - right.bucket.value)

    for (let index = 0; index < bucketed.length - 1; index += 1) {
      const lower = bucketed[index].outcome
      const upper = bucketed[index + 1].outcome
      const upperChange5m = upper.change5m ?? 0
      const lowerChange5m = lower.change5m ?? 0
      const upperChange1m = upper.change1m ?? 0
      const lowerChange1m = lower.change1m ?? 0
      const upperPrice = upper.currentPrice ?? 0
      const lowerPrice = lower.currentPrice ?? 0
      const priceGap = Math.abs(upperPrice - lowerPrice)
      const isConfirmedShift = upperChange5m >= 0.08 && lowerChange5m <= -0.08 && upperPrice >= 0.2 && priceGap <= 0.35
      const isEmergencyShift = upperChange1m >= 0.06 && lowerChange1m <= -0.06 && upperPrice >= 0.12 && priceGap <= 0.45

      if (isConfirmedShift || isEmergencyShift) {
        signals.push({
          id: `${cityState.city.id}-${lower.assetId}-${upper.assetId}-bucket-shift-up`,
          kind: 'bucket_shift_up',
          cityName: cityState.city.nameEn,
          title: `上跳迁移 ${lower.label} -> ${upper.label}`,
          detail: `${upper.label} ${formatSignedPct(upper.change5m)} / 5m，${lower.label} ${formatSignedPct(lower.change5m)} / 5m`,
          primaryLabel: upper.label,
          primaryPrice: upper.currentPrice,
          primaryChange1m: upper.change1m,
          primaryChange5m: upper.change5m,
          secondaryLabel: lower.label,
          secondaryPrice: lower.currentPrice,
          secondaryChange1m: lower.change1m,
          secondaryChange5m: lower.change5m,
          priority: isEmergencyShift ? 150 : 140,
          at,
        })
      }
    }

    allOutcomes.forEach((outcome) => {
      const importantTags = outcome.alertTags
        .map(getSignalStyleKind)
        .filter((kind): kind is WeatherMarketTradingSignalKind => Boolean(kind))

      importantTags.forEach((kind) => {
        const priority = kind === 'unlock_95' ? 120 : kind === 'drop' ? 80 : 70
        signals.push({
          id: `${cityState.city.id}-${outcome.assetId}-${kind}`,
          kind,
          cityName: cityState.city.nameEn,
          title: kind === 'unlock_95' ? `${outcome.label} 锁定滑落` : kind === 'drop' ? `${outcome.label} 急跌` : `${outcome.label} 急拉`,
          detail: this.describeAlert(kind === 'unlock_95' ? 'unlock_95' : kind === 'drop' ? 'drop' : 'surge', outcome),
          primaryLabel: outcome.label,
          primaryPrice: outcome.currentPrice,
          primaryChange1m: outcome.change1m,
          primaryChange5m: outcome.change5m,
          priority,
          at: outcome.lastWsAt || outcome.updatedAt || at,
        })
      })
    })

    return signals
  }

  private async runDiscovery() {
    this.discoveryStatus = 'discovering'
    this.wsError = null
    const dbCities = weatherCityRepository
      .listActive()
      .map(mapWeatherCity)
      .filter((city) => cityMatchesRegions(city, this.activeRegions))
    const nextCities = new Map<number, RuntimeCity>()
    const nextOutcomes = new Map<string, RuntimeOutcome>()

    await Promise.all(
      dbCities.map(async (city) => {
        const eventSlug = buildCityEventSlug(city.nameEn, this.dateSlug)
        const href = `https://polymarket.com/event/${eventSlug}`

        try {
          const event = await fetchEventBySlug(eventSlug)
          if (!event?.id) {
            nextCities.set(city.id, {
              city,
              eventFound: false,
              eventId: null,
              eventTitle: null,
              eventSlug,
              href,
              status: 'missing',
              error: 'No event found',
              assetIds: [],
            })
            return
          }

          const discovered = this.extractOutcomes(city, event, eventSlug, href)
          nextCities.set(city.id, {
            city,
            eventFound: true,
            eventId: event.id,
            eventTitle: event.title ?? null,
            eventSlug,
            href,
            status: 'active',
            error: null,
            assetIds: discovered.map((outcome) => outcome.assetId),
          })

          discovered.forEach((outcome) => {
            const existing = this.outcomes.get(outcome.assetId)
            const currentPrice = existing ? getCurrentPrice(existing) : outcome.yesPrice
            nextOutcomes.set(outcome.assetId, {
              ...outcome,
              bestBid: existing?.bestBid ?? null,
              bestAsk: existing?.bestAsk ?? null,
              mid: existing?.mid ?? null,
              lastTradePrice: existing?.lastTradePrice ?? null,
              lastWsAt: existing?.lastWsAt ?? null,
              firstSeenPrice: existing?.firstSeenPrice ?? currentPrice,
              history: existing?.history ?? (currentPrice == null ? [] : [{ t: new Date().toISOString(), p: currentPrice }]),
              tickHistory: existing?.tickHistory ?? (currentPrice == null ? [] : [{ t: new Date().toISOString(), p: currentPrice }]),
            })
          })
        } catch (error) {
          nextCities.set(city.id, {
            city,
            eventFound: false,
            eventId: null,
            eventTitle: null,
            eventSlug,
            href,
            status: 'error',
            error: error instanceof Error ? error.message : 'Unknown error',
            assetIds: [],
          })
        }
      }),
    )

    this.cities = nextCities
    this.outcomes = nextOutcomes
    await this.hydratePriceHistory()
    this.discoveryStatus = 'ready'
    this.connectWs()
  }

  private async hydratePriceHistory() {
    const outcomes = Array.from(this.outcomes.values())
    if (!outcomes.length) return

    const endTs = Math.floor(Date.now() / 1000)
    const startTs = Math.floor((Date.now() - PRICE_HISTORY_LOOKBACK_MS) / 1000)
    const chunks: RuntimeOutcome[][] = []
    for (let index = 0; index < outcomes.length; index += 20) {
      chunks.push(outcomes.slice(index, index + 20))
    }

    await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const response = await fetch(CLOB_BATCH_PRICE_HISTORY_API, {
            method: 'POST',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'poly-lite-weather-market/0.1',
            },
            body: JSON.stringify({
              markets: chunk.map((outcome) => outcome.assetId),
              start_ts: startTs,
              end_ts: endTs,
              interval: 'all',
              fidelity: PRICE_HISTORY_FIDELITY_MINUTES,
            }),
          })
          if (!response.ok) return
          const payload = (await response.json()) as BatchPriceHistoryResponse
          chunk.forEach((outcome) => {
            const rawPoints = getHistoryForAsset(payload, outcome.assetId)
            const historical = rawPoints
              .map(normalizeHistoryPoint)
              .filter((point): point is { t: string; p: number } => Boolean(point))
            if (!historical.length) return
            outcome.history = mergeHistory(historical, outcome.history, getCurrentPrice(outcome))
          })
        } catch {
          // History is a chart enhancement; the live WS stream should continue even if it fails.
        }
      }),
    )
  }

  private extractOutcomes(city: City, event: GammaEvent, eventSlug: string, eventHref: string) {
    return (event.markets ?? [])
      .filter((market) => market.id && market.active && !market.archived && !market.closed)
      .map((market) => {
        const tokenIds = parseJsonArray(market.clobTokenIds).map(String)
        const outcomes = parseJsonArray(market.outcomes).map(String)
        const yesIndex = Math.max(0, outcomes.findIndex((outcome) => outcome.toLowerCase() === 'yes'))
        const assetId = tokenIds[yesIndex] || tokenIds[0]
        if (!assetId) return null
        const { yesPrice } = parseOutcomePrices(market.outcomePrices)
        return {
          city,
          eventId: event.id!,
          eventTitle: event.title ?? '',
          eventSlug,
          eventHref,
          marketId: market.id!,
          conditionId: market.conditionId ?? null,
          assetId,
          label: compactMarketLabel(market),
          question: market.question ?? '',
          slug: market.slug ?? '',
          yesPrice,
          volume: market.volumeNum ?? toNumber(market.volume),
          liquidity: market.liquidityNum ?? toNumber(market.liquidity),
          acceptingOrders: Boolean(market.acceptingOrders),
          active: Boolean(market.active && !market.archived && !market.closed),
          updatedAt: market.updatedAt ?? null,
        } satisfies DiscoveredOutcome
      })
      .filter((outcome): outcome is DiscoveredOutcome => Boolean(outcome))
  }

  private connectWs() {
    const assetIds = Array.from(this.outcomes.keys())
    if (!assetIds.length) return

    const assetKey = assetIds.join(',')
    if ((this.wsStatus === 'open' || this.wsStatus === 'connecting') && assetKey === this.lastConnectAssetKey) return

    this.lastConnectAssetKey = assetKey
    this.wsStatus = 'connecting'
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    const previousSocket = this.ws
    previousSocket?.close()

    const socket = new WebSocket(CLOB_MARKET_WS)
    this.ws = socket

    socket.onopen = () => {
      if (this.ws !== socket) return
      this.wsStatus = 'open'
      this.wsError = null
      socket.send(JSON.stringify({ assets_ids: assetIds, type: 'market', custom_feature_enabled: true }))
    }

    socket.onmessage = (event) => {
      if (this.ws !== socket) return
      this.handleWsMessage(String(event.data))
    }

    socket.onerror = () => {
      if (this.ws !== socket) return
      this.wsStatus = 'error'
      this.wsError = 'Polymarket market WebSocket error'
    }

    socket.onclose = (event) => {
      if (this.ws !== socket) return
      this.wsStatus = 'closed'
      this.wsError = event.reason || `Polymarket market WebSocket closed (${event.code})`
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
      this.reconnectTimer = setTimeout(() => this.connectWs(), 5000)
    }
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

      if (eventType === 'book') {
        const assetId = String(record.asset_id || record.assetId || '')
        const outcome = this.outcomes.get(assetId)
        if (!outcome) return
        const bids = Array.isArray(record.bids) ? record.bids : []
        const asks = Array.isArray(record.asks) ? record.asks : []
        outcome.bestBid = this.extractBestPrice(bids, 'bid')
        outcome.bestAsk = this.extractBestPrice(asks, 'ask')
        this.recordPrice(outcome)
        return
      }

      if (eventType === 'price_change') {
        const changes = Array.isArray(record.price_changes)
          ? record.price_changes
          : Array.isArray(record.changes)
            ? record.changes
            : []
        changes.forEach((change) => {
          if (!change || typeof change !== 'object') return
          const next = change as Record<string, unknown>
          const assetId = String(next.asset_id || next.assetId || '')
          const outcome = this.outcomes.get(assetId)
          if (!outcome) return
          const bestBid = toNumber(next.best_bid)
          const bestAsk = toNumber(next.best_ask)
          if (bestBid != null) outcome.bestBid = bestBid
          if (bestAsk != null) outcome.bestAsk = bestAsk
          this.recordPrice(outcome)
        })
        return
      }

      if (eventType === 'best_bid_ask') {
        const assetId = String(record.asset_id || record.assetId || '')
        const outcome = this.outcomes.get(assetId)
        if (!outcome) return
        outcome.bestBid = toNumber(record.best_bid)
        outcome.bestAsk = toNumber(record.best_ask)
        this.recordPrice(outcome)
        return
      }

      if (eventType === 'last_trade_price') {
        const assetId = String(record.asset_id || record.assetId || '')
        const outcome = this.outcomes.get(assetId)
        if (!outcome) return
        outcome.lastTradePrice = toNumber(record.price)
        this.recordPrice(outcome)
      }
    })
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

  private recordPrice(outcome: RuntimeOutcome) {
    const now = new Date().toISOString()
    const nowMs = Date.now()
    outcome.lastWsAt = now
    outcome.mid = outcome.bestBid != null && outcome.bestAsk != null ? (outcome.bestBid + outcome.bestAsk) / 2 : null
    const currentPrice = getCurrentPrice(outcome)
    if (currentPrice == null) return
    if (outcome.firstSeenPrice == null) outcome.firstSeenPrice = currentPrice

    const lastTick = outcome.tickHistory[outcome.tickHistory.length - 1]
    if (!lastTick || Math.abs(lastTick.p - currentPrice) >= 0.0001) {
      outcome.tickHistory.push({ t: now, p: currentPrice })
      outcome.tickHistory = trimRecentHistory(outcome.tickHistory, 10 * 60_000)
    }

    const last = outcome.history[outcome.history.length - 1]
    const lastTime = last ? new Date(last.t).getTime() : 0
    if (!last || nowMs - lastTime >= CHART_SAMPLE_MS) {
      outcome.history.push({ t: now, p: currentPrice })
      if (outcome.history.length > MAX_HISTORY_POINTS) {
        outcome.history = outcome.history.slice(-MAX_HISTORY_POINTS)
      }
    } else if (Math.abs(last.p - currentPrice) >= 0.0001) {
      last.p = currentPrice
    }
  }

  private toOutcomeSnapshot(outcome: RuntimeOutcome): WeatherMarketOutcomeSnapshot {
    const currentPrice = getCurrentPrice(outcome)
    const spread = outcome.bestBid != null && outcome.bestAsk != null ? Math.max(0, outcome.bestAsk - outcome.bestBid) : null
    const change1m = getChangeSince(outcome.tickHistory, 60_000, currentPrice)
    const change5m = getChangeSince(outcome.tickHistory, 5 * 60_000, currentPrice)
    const changeSession = currentPrice != null && outcome.firstSeenPrice != null ? currentPrice - outcome.firstSeenPrice : null
    const jumpScore = Math.max(Math.abs(change1m ?? 0), Math.abs(change5m ?? 0))
    const stabilityScore = currentPrice == null ? 0 : Math.max(0, Math.min(100, currentPrice * 100 - (spread ?? 0.08) * 250 - Math.abs(change1m ?? 0) * 80))
    const alertTags = buildAlertTags(outcome, currentPrice, spread)

    return {
      assetId: outcome.assetId,
      marketId: outcome.marketId,
      conditionId: outcome.conditionId,
      label: outcome.label,
      question: outcome.question,
      slug: outcome.slug,
      yesPrice: outcome.yesPrice,
      bestBid: outcome.bestBid,
      bestAsk: outcome.bestAsk,
      mid: outcome.mid,
      lastTradePrice: outcome.lastTradePrice,
      currentPrice,
      spread,
      volume: outcome.volume,
      liquidity: outcome.liquidity,
      acceptingOrders: outcome.acceptingOrders,
      active: outcome.active,
      updatedAt: outcome.updatedAt,
      lastWsAt: outcome.lastWsAt,
      firstSeenPrice: outcome.firstSeenPrice,
      changeSession,
      change1m,
      change5m,
      jumpScore,
      stabilityScore,
      alertTags,
      history: outcome.history,
    }
  }

  private describeAlert(kind: WeatherMarketAlertKind, outcome: WeatherMarketOutcomeSnapshot) {
    if (kind === 'surge') return `短线拉升至 ${formatPct(outcome.currentPrice)}`
    if (kind === 'drop') return `短线回落至 ${formatPct(outcome.currentPrice)}`
    if (kind === 'breakout_70') return `突破 70%：${formatPct(outcome.currentPrice)}`
    if (kind === 'breakdown_70') return `跌破 70%：${formatPct(outcome.currentPrice)}`
    if (kind === 'unlock_95') return `从锁定区滑落：${formatPct(outcome.currentPrice)}`
    if (kind === 'locked_90') return `接近锁定：${formatPct(outcome.currentPrice)}`
    if (kind === 'wide_spread') return `价差偏宽：${formatPct(outcome.spread)}`
    return '盘口暂不可交易'
  }
}

const globalForWeatherMarket = globalThis as typeof globalThis & {
  __weatherMarketService?: WeatherMarketService
}

export const weatherMarketService = globalForWeatherMarket.__weatherMarketService ?? new WeatherMarketService()
globalForWeatherMarket.__weatherMarketService = weatherMarketService
