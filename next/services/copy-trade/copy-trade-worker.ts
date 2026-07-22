import { copyTradeRepository } from '@/database/repositories/copy-trade-repository'
import { placePolymarketFakOrder } from '@/services/polymarket/fak-order-client'

const DEFAULT_SOURCE_WALLET = '0x6011655c4afb76f36dd1b08a137a1ba73466b31e'
const ACTIVITY_URL = 'https://data-api.polymarket.com/activity'

type Activity = Record<string, unknown>
type WorkerDetails = {
  sourceWallet: string
  pollIntervalMs: number
  lastPollAt: string | null
  lastSuccessAt: string | null
  lastHttpStatus: number | null
  lastLatencyMs: number | null
  lastSeenTimestamp: number | null
  baselineAt: string | null
  baselineActivityCount: number | null
  detectedBuyCount: number
  claimedOrderCount: number
}

function enabled() { return ['1', 'true', 'yes', 'on'].includes(process.env.COPY_TRADE_ENABLED?.trim().toLowerCase() ?? '') }
function positiveEnv(name: string, fallback: number, minimum: number) {
  const value = Number(process.env[name] ?? fallback)
  return Number.isFinite(value) && value >= minimum ? value : fallback
}
function numeric(value: unknown) { const result = Number(value); return Number.isFinite(result) ? result : null }
function timestamp(activity: Activity) { const value = numeric(activity.timestamp); return value == null ? null : Math.floor(value) }
function sourceKey(activity: Activity) { return String(activity.transactionHash || `${activity.asset ?? ''}:${activity.timestamp ?? ''}:${activity.price ?? ''}:${activity.size ?? ''}`) }
function eventKey(activity: Activity) {
  const eventSlug = String(activity.eventSlug ?? '').trim()
  if (eventSlug) return `event:${eventSlug}`
  const conditionId = String(activity.conditionId ?? '').trim()
  if (conditionId) return `condition:${conditionId}`
  return `trade:${sourceKey(activity)}`
}

export class CopyTradeWorker {
  private readonly sourceWallet = (process.env.COPY_TRADE_SOURCE_WALLET?.trim() || DEFAULT_SOURCE_WALLET).toLowerCase()
  private readonly pollIntervalMs = positiveEnv('COPY_TRADE_POLL_INTERVAL_MS', 300, 200)
  private readonly amountUsd = positiveEnv('COPY_TRADE_BUY_AMOUNT_USD', 1, 0.01)
  private readonly maxSpendUsd = Math.max(this.amountUsd, positiveEnv('WEATHER_SHADOW_MAX_SPEND_USD', 1.05, 0.01))
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private tickInFlight = false
  private startedAt: string | null = null
  private details: WorkerDetails = {
    sourceWallet: this.sourceWallet, pollIntervalMs: this.pollIntervalMs, lastPollAt: null, lastSuccessAt: null,
    lastHttpStatus: null, lastLatencyMs: null, lastSeenTimestamp: null, baselineAt: null, baselineActivityCount: null,
    detectedBuyCount: 0, claimedOrderCount: 0,
  }

  start() {
    if (this.running) return
    this.running = true
    this.startedAt = new Date().toISOString()
    copyTradeRepository.ensureTables()
    this.details.lastSeenTimestamp = copyTradeRepository.getCursor(this.sourceWallet)
    this.persist(null)
    void this.tick()
  }

  stop() { this.running = false; this.startedAt = null; if (this.timer) clearTimeout(this.timer); this.timer = null; this.persist(null, false) }

  private persist(error: string | null, isEnabled = enabled()) {
    copyTradeRepository.updateRuntimeStatus({ enabled: isEnabled, startedAt: this.startedAt, lastHeartbeatAt: new Date().toISOString(), lastError: error, details: this.details })
  }

  private schedule() { if (this.running) this.timer = setTimeout(() => void this.tick(), this.pollIntervalMs) }

  private async tick() {
    if (!this.running || this.tickInFlight) return
    this.tickInFlight = true
    this.details.lastPollAt = new Date().toISOString()
    const started = Date.now()
    try {
      const url = new URL(ACTIVITY_URL)
      url.searchParams.set('limit', '100')
      url.searchParams.set('sortBy', 'TIMESTAMP')
      url.searchParams.set('sortDirection', 'DESC')
      url.searchParams.set('user', this.sourceWallet)
      const response = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { 'User-Agent': 'poly-lite-copy-trade/1.0' } })
      this.details.lastHttpStatus = response.status
      if (!response.ok) throw new Error(`Activity API HTTP ${response.status}`)
      const activities = await response.json() as unknown
      if (!Array.isArray(activities)) throw new Error('Activity API returned a non-array payload')
      const records = activities.filter((item): item is Activity => Boolean(item) && typeof item === 'object')
      const newestTimestamp = records.map(timestamp).filter((value): value is number => value != null).reduce((max, value) => Math.max(max, value), 0)

      // First startup establishes a watermark only: never copy historical trades by accident.
      if (this.details.lastSeenTimestamp == null) {
        for (const activity of records) {
          if (String(activity.side ?? '').toUpperCase() === 'BUY') {
            copyTradeRepository.claimSourceActivity({ sourceKey: sourceKey(activity), sourceWallet: this.sourceWallet, sourceTimestamp: timestamp(activity) })
          }
        }
        this.details.lastSeenTimestamp = newestTimestamp || null
        this.details.baselineAt = new Date().toISOString()
        this.details.baselineActivityCount = records.length
        if (newestTimestamp) copyTradeRepository.setCursor(this.sourceWallet, newestTimestamp)
      } else {
        const newBuys = records
          .filter((item) => String(item.side ?? '').toUpperCase() === 'BUY')
          .sort((left, right) => (timestamp(left) ?? 0) - (timestamp(right) ?? 0))
        for (const activity of newBuys) {
          if (copyTradeRepository.claimSourceActivity({ sourceKey: sourceKey(activity), sourceWallet: this.sourceWallet, sourceTimestamp: timestamp(activity) })) this.handleBuy(activity)
        }
        if (newestTimestamp > this.details.lastSeenTimestamp) {
          this.details.lastSeenTimestamp = newestTimestamp
          copyTradeRepository.setCursor(this.sourceWallet, newestTimestamp)
        }
      }
      this.details.lastSuccessAt = new Date().toISOString()
      this.details.lastLatencyMs = Date.now() - started
      this.persist(null)
    } catch (error) {
      this.details.lastLatencyMs = Date.now() - started
      this.persist(error instanceof Error ? error.message : String(error))
    } finally {
      this.tickInFlight = false
      this.schedule()
    }
  }

  private handleBuy(activity: Activity) {
    if (!enabled()) return
    this.details.detectedBuyCount += 1
    const assetId = String(activity.asset ?? '').trim()
    if (!assetId) return
    const key = eventKey(activity)
    const now = new Date().toISOString()
    const claimed = copyTradeRepository.claimOrder({
      event_key: key, source_wallet: this.sourceWallet, source_transaction_hash: String(activity.transactionHash ?? '') || null,
      source_timestamp: timestamp(activity), event_slug: String(activity.eventSlug ?? '') || null, market_slug: String(activity.slug ?? '') || null,
      condition_id: String(activity.conditionId ?? '') || null, asset_id: assetId, outcome: String(activity.outcome ?? '') || null,
      title: String(activity.title ?? '') || null, target_price: numeric(activity.price), target_size: numeric(activity.size),
      target_usdc_size: numeric(activity.usdcSize), amount_usd: this.amountUsd, max_spend_usd: this.maxSpendUsd,
      detected_at: now, attempted_at: now,
    })
    if (!claimed) return
    this.details.claimedOrderCount += 1
    // The SQLite claim above completes before this asynchronous network request, preventing duplicate FAKs.
    void placePolymarketFakOrder({ tokenId: assetId, amount: this.amountUsd, maxSpend: this.maxSpendUsd })
      .then((response) => copyTradeRepository.updateOrder(key, { status: 'submitted', reason: 'copy_trade_fak_submitted', response }))
      .catch((error) => copyTradeRepository.updateOrder(key, { status: 'failed', reason: 'copy_trade_fak_failed', error: error instanceof Error ? error.message : String(error) }))
  }
}
