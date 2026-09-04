import {
  weatherPositionFuseRepository,
  type FuseExitRow,
} from '@/database/repositories/weather-position-fuse-repository'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'
import { logSqliteLock } from '@/database/db'
import { sendBarkNotification } from '@/services/notifications/bark-notifier'
import {
  auditPolymarketOrder,
  cancelPolymarketOrder,
  cancelPolymarketTokenOrders,
  placePolymarketSellFakOrder,
  placePolymarketSellGtdOrder,
  reconcilePolymarketOrder,
} from '@/services/polymarket/fak-order-client'
import {
  orderRecoveryEvidence,
  resolveSellOrderFacts,
  type OrderRecoveryAudit,
} from '@/services/polymarket/order-recovery'
import type { AbnormalWeatherMatch } from './abnormal-weather'
import { fetchClobBook, sellPostOnlyPrice } from './clob-book-client'
import { fetchNoPositionsForEvent, type PolymarketCurrentPosition } from './polymarket-position-client'
import { shouldSuppressFuseForCurrentPrice } from './three-source-condition'
import { selectFuseMarketWindow, type FuseMarketLadderSnapshot } from './market-window'
import { modelFuseReverseYesRegistrar } from './model-fuse-reverse-yes-registrar'
import { modelFuseReverseYesWorker } from './model-fuse-reverse-yes-worker'

const EPSILON = 0.000_001
const PASSIVE_ATTEMPTS = 3
const DEFAULT_SELL_GTD_REST_SCHEDULE_MS = [60_000, 120_000, 360_000] as const

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase()
  return value ? ['1', 'true', 'yes', 'on'].includes(value) : fallback
}

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isFinite(value) ? value : fallback
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function sellGtdRestDurationMs(
  attempt: number,
  schedule: ReadonlyArray<number> = DEFAULT_SELL_GTD_REST_SCHEDULE_MS,
) {
  const index = Math.max(0, Math.min(2, Math.floor(attempt) - 1))
  return Math.max(5_000, Number(schedule[index]) || schedule[2] || DEFAULT_SELL_GTD_REST_SCHEDULE_MS[2])
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.stack || error.message : String(error)
}

export function extractOrderId(response: unknown) {
  if (!response || typeof response !== 'object') return null
  const row = response as Record<string, unknown>
  const value = row.orderId ?? row.orderID ?? row.order_id ?? row.id
  return typeof value === 'string' && value ? value : null
}

function normalizedShares(value: unknown, requestedShares: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  if (parsed <= requestedShares + EPSILON) return parsed
  const baseUnits = parsed / 1_000_000
  return baseUnits <= requestedShares + EPSILON ? baseUnits : null
}

export function filledSharesFromResponse(response: unknown, requestedShares: number) {
  if (!response || typeof response !== 'object') return 0
  const row = response as Record<string, unknown>
  const direct = normalizedShares(row.filledShares ?? row.sizeMatched ?? row.size_matched, requestedShares) ?? 0
  const reconciliation = row.reconciliation && typeof row.reconciliation === 'object'
    ? row.reconciliation as Record<string, unknown>
    : null
  const reconciled = normalizedShares(reconciliation?.filledShares, requestedShares) ?? 0
  return Math.min(requestedShares, Math.max(direct, reconciled))
}

function reconciliationState(response: unknown, requestedShares: number) {
  if (!response || typeof response !== 'object') return { filledShares: 0, isOpen: false, terminal: false }
  const row = response as Record<string, unknown>
  return {
    filledShares: Math.min(requestedShares, normalizedShares(row.filledShares, requestedShares) ?? 0),
    isOpen: typeof row.isOpen === 'boolean' ? row.isOpen : false,
    terminal: typeof row.terminal === 'boolean' ? row.terminal : false,
  }
}

export type WeatherFuseTrigger = {
  cityName: string
  stationIcao: string
  eventId: number
  eventSlug: string
  localDate: string
  sourceType: 'METAR' | 'SPECI' | 'TAF'
  triggerType?: 'abnormal_weather' | 'speci_impact'
  reason?: string
  marketLadder?: FuseMarketLadderSnapshot | null
  evidence: {
    dedupeKey: string
    observedAt: string
    raw: string
    abnormal: AbnormalWeatherMatch[]
    details?: unknown
  }
}

export type ThreeSourceConditionFuseTrigger = {
  cityName: string
  stationIcao: string
  eventId: number
  eventSlug: string
  localDate: string
  bucketLabel: string
  signalId: number | null
  position: PolymarketCurrentPosition
  sourceKey: string
  evaluatedAt: string
  reason: string
  snapshot: unknown
  marketLadder?: FuseMarketLadderSnapshot | null
}

export type SpeciPositionFuseTrigger = {
  cityName: string
  stationIcao: string
  eventId: number
  eventSlug: string
  localDate: string
  bucketLabel: string
  position: PolymarketCurrentPosition
  reason: string
  sourceKey: string
  evaluatedAt: string
  snapshot: unknown
  abnormalCodes: string[]
  marketLadder?: FuseMarketLadderSnapshot | null
}

type PositionFuseContext = {
  triggerType: 'abnormal_weather' | 'speci_impact' | 'signal_condition_invalidated'
  cityName: string
  stationIcao: string
  eventId: number
  eventSlug: string
  evidenceKey: string
  evidenceAt: string
  evidenceRaw: string
  evidenceCodes: string[]
  signalId: number | null
  reason: string
  snapshot: unknown
  weatherSource: 'METAR' | 'SPECI' | 'TAF' | null
  localDate: string | null
  bucketLabel: string | null
  marketLadder: FuseMarketLadderSnapshot | null
}

type SellOrderVerification = {
  confirmedClosed: boolean
  filledShares: number
  remainingShares: number
  checks: unknown[]
  error: string | null
}

type ExitProgressUpdate = Parameters<typeof weatherPositionFuseRepository.setProgress>[1]
type ExitOrderRecord = Parameters<typeof weatherPositionFuseRepository.recordOrder>[0]

class WeatherPositionFuseExecutor {
  private readonly realOrderEnabled = boolEnv('WEATHER_POSITION_FUSE_REAL_ORDER_ENABLED')
  private readonly passiveRestScheduleMs = [
    Math.max(5_000, numberEnv('WEATHER_POSITION_FUSE_GTD_FIRST_REST_MS', DEFAULT_SELL_GTD_REST_SCHEDULE_MS[0])),
    Math.max(5_000, numberEnv('WEATHER_POSITION_FUSE_GTD_SECOND_REST_MS', DEFAULT_SELL_GTD_REST_SCHEDULE_MS[1])),
    Math.max(5_000, numberEnv('WEATHER_POSITION_FUSE_GTD_THIRD_REST_MS', DEFAULT_SELL_GTD_REST_SCHEDULE_MS[2])),
  ]
  private readonly verificationAttempts = Math.max(2, Math.min(5, numberEnv('WEATHER_POSITION_FUSE_VERIFY_ATTEMPTS', 5)))
  private readonly verificationDelayMs = Math.max(500, numberEnv('WEATHER_POSITION_FUSE_VERIFY_DELAY_MS', 2_000))
  private readonly wallet = (process.env.POLYMARKET_FUNDER_ADDRESS || process.env.POLYMARKET_WALLET_ADDRESS || '').trim()

  private pauseSell(exitId: number, remainingSize: number) {
    this.persistProgress(exitId, {
      remainingSize,
      status: 'partial',
      reason: 'manual_sell_paused',
      error: null,
    })
    return 'partial' as const
  }

  private manualIntervention(exitId: number, remainingSize: number) {
    this.persistProgress(exitId, {
      remainingSize,
      status: 'partial',
      reason: 'manual_trading_control',
      error: null,
    })
    return 'partial' as const
  }

  private persistProgress(exitId: number, update: ExitProgressUpdate) {
    try {
      weatherPositionFuseRepository.setProgress(exitId, update)
    } catch (error) {
      // Persistence is audit/UI state. Once execution has started, a SQLite
      // write problem must not replace exchange truth or abort position safety.
      logSqliteLock('weather-position-fuse.exit-progress', error)
      console.error(`[WEATHER-POSITION-FUSE] progress persistence failed exit=${exitId}: ${errorMessage(error)}`)
    }
  }

  private persistOrder(input: ExitOrderRecord) {
    try {
      weatherPositionFuseRepository.recordOrder(input)
    } catch (error) {
      logSqliteLock('weather-position-fuse.order-audit', error)
      console.error(`[WEATHER-POSITION-FUSE] order persistence failed exit=${input.exitId}: ${errorMessage(error)}`)
    }
  }

  private async notify(input: Parameters<typeof sendBarkNotification>[0]) {
    try {
      await sendBarkNotification(input)
    } catch (error) {
      console.error(`[WEATHER-POSITION-FUSE] Bark notification failed: ${errorMessage(error)}`)
    }
  }

  private async currentPosition(eventId: number, assetId: string) {
    const positions = await fetchNoPositionsForEvent(this.wallet, eventId)
    return positions.find((item) => item.asset === assetId) ?? null
  }

  private async confirmNoOpenOrders(assetId: string) {
    const checks: unknown[] = []
    for (let attempt = 1; attempt <= this.verificationAttempts; attempt += 1) {
      try {
        const audit = await auditPolymarketOrder({ orderId: `preflight:${assetId}`, tokenId: assetId }) as OrderRecoveryAudit
        checks.push({ attempt, audit })
        if (!audit.openOrders.length) return { confirmed: true, checks }
        await cancelPolymarketTokenOrders({ tokenId: assetId })
      } catch (error) {
        checks.push({ attempt, error: errorMessage(error) })
      }
      if (attempt < this.verificationAttempts) await wait(this.verificationDelayMs)
    }
    return { confirmed: false, checks }
  }

  /**
   * A fetchOrder status is advisory only. Two stable observations of the
   * token's open orders, exact-order trades and real position are required
   * before another SELL may be submitted.
   */
  private async verifySellOrder(input: {
    eventId: number
    assetId: string
    orderId: string
    requestedShares: number
    positionBefore: number
    reconciledFilledShares: number
  }): Promise<SellOrderVerification> {
    const checks: unknown[] = []
    let confirmedClosed = 0
    let previousRemaining: number | null = null
    // Only order-linked trade/reconciliation evidence may accumulate across
    // checks. A single transient empty positions response must never become a
    // remembered full fill before the second stable confirmation arrives.
    let exchangeFilledShares = Math.max(0, input.reconciledFilledShares)
    let lastError: string | null = null

    for (let attempt = 1; attempt <= this.verificationAttempts; attempt += 1) {
      try {
        const [auditValue, position] = await Promise.all([
          auditPolymarketOrder({ orderId: input.orderId, tokenId: input.assetId }),
          this.currentPosition(input.eventId, input.assetId),
        ])
        const audit = auditValue as OrderRecoveryAudit
        const evidence = orderRecoveryEvidence(audit, input.orderId)
        exchangeFilledShares = Math.max(exchangeFilledShares, evidence.filledShares)
        const facts = resolveSellOrderFacts({
          requestedShares: input.requestedShares,
          positionBefore: input.positionBefore,
          positionAfter: position?.size ?? 0,
          reconciledFilledShares: exchangeFilledShares,
          evidence,
        })
        checks.push({ attempt, audit, position, facts })
        lastError = null

        if (!facts.confirmedClosed) {
          confirmedClosed = 0
          previousRemaining = null
          if (facts.reason === 'open_order') {
            // Cancellation acknowledgements and fetchOrder status can lag. The
            // live open-order list is authoritative, so clear it once more.
            await cancelPolymarketTokenOrders({ tokenId: input.assetId })
          }
        } else if (previousRemaining != null && Math.abs(previousRemaining - facts.remainingShares) <= EPSILON) {
          confirmedClosed += 1
        } else {
          confirmedClosed = 1
          previousRemaining = facts.remainingShares
        }

        if (confirmedClosed >= 2) {
          return {
            confirmedClosed: true,
            filledShares: facts.filledShares,
            remainingShares: facts.remainingShares,
            checks,
            error: null,
          }
        }
      } catch (error) {
        lastError = errorMessage(error)
        checks.push({ attempt, error: lastError })
        confirmedClosed = 0
        previousRemaining = null
      }
      if (attempt < this.verificationAttempts) await wait(this.verificationDelayMs)
    }

    return {
      confirmedClosed: false,
      filledShares: exchangeFilledShares,
      remainingShares: Math.max(0, input.positionBefore - exchangeFilledShares),
      checks,
      error: lastError,
    }
  }

  async execute(trigger: WeatherFuseTrigger) {
    // Persist the event-level kill switch before any network or order work. The
    // independent BUY worker reads this latch before it may submit another BUY.
    weatherPositionFuseRepository.recordEventFuse({
      eventId: trigger.eventId,
      eventSlug: trigger.eventSlug,
      stationIcao: trigger.stationIcao,
      cityName: trigger.cityName,
      metarDedupeKey: trigger.evidence.dedupeKey,
      metarObservedAt: trigger.evidence.observedAt,
      metarRaw: trigger.evidence.raw,
      abnormalCodes: trigger.evidence.abnormal.map((item) => item.token),
      weatherSource: trigger.sourceType,
      localDate: trigger.localDate,
      triggerType: trigger.triggerType ?? 'abnormal_weather',
      triggerReason: trigger.reason ?? null,
      triggerSnapshot: trigger.evidence.details ?? null,
      enforced: this.realOrderEnabled,
    })
    const context: PositionFuseContext = {
      triggerType: trigger.triggerType ?? 'abnormal_weather',
      cityName: trigger.cityName,
      stationIcao: trigger.stationIcao,
      eventId: trigger.eventId,
      eventSlug: trigger.eventSlug,
      evidenceKey: trigger.evidence.dedupeKey,
      evidenceAt: trigger.evidence.observedAt,
      evidenceRaw: trigger.evidence.raw,
      evidenceCodes: trigger.evidence.abnormal.map((item) => item.token),
      signalId: null,
      reason: trigger.reason
        ?? `${trigger.sourceType === 'TAF' ? '机场 TAF 预报' : '机场实况'}出现异常天气：${trigger.evidence.abnormal.map((item) => item.token).join(', ')}`,
      snapshot: {
        triggerType: trigger.triggerType ?? 'abnormal_weather',
        sourceType: trigger.sourceType,
        evidence: trigger.evidence,
      },
      weatherSource: trigger.sourceType,
      localDate: trigger.localDate,
      bucketLabel: null,
      marketLadder: trigger.marketLadder ?? null,
    }
    const positions = await fetchNoPositionsForEvent(this.wallet, trigger.eventId)
    if (!positions.length) return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    let completed = 0
    let partial = 0
    let shadow = 0
    let handled = 0
    for (const position of positions) {
      const result = await this.exitPosition(context, position)
      if (result === 'ignored') continue
      handled += 1
      if (result === 'completed') completed += 1
      else if (result === 'shadow') shadow += 1
      else if (result === 'partial') partial += 1
    }
    return { positions: handled, completed, partial, shadow }
  }

  async executeCondition(trigger: ThreeSourceConditionFuseTrigger) {
    const context: PositionFuseContext = {
      triggerType: 'signal_condition_invalidated',
      cityName: trigger.cityName,
      stationIcao: trigger.stationIcao,
      eventId: trigger.eventId,
      eventSlug: trigger.eventSlug,
      evidenceKey: trigger.sourceKey,
      evidenceAt: trigger.evaluatedAt,
      evidenceRaw: JSON.stringify(trigger.snapshot),
      evidenceCodes: ['THREE_SOURCE_CONDITION_INVALIDATED'],
      signalId: trigger.signalId,
      reason: trigger.reason,
      snapshot: trigger.snapshot,
      weatherSource: null,
      localDate: trigger.localDate,
      bucketLabel: trigger.bucketLabel,
      marketLadder: trigger.marketLadder ?? null,
    }
    const current = trigger.position
    if (current.size <= EPSILON) return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    const result = await this.exitPosition(context, current)
    if (result === 'ignored') return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    return {
      positions: 1,
      completed: result === 'completed' ? 1 : 0,
      partial: result === 'partial' ? 1 : 0,
      shadow: result === 'shadow' ? 1 : 0,
    }
  }

  async executeSpeciPosition(trigger: SpeciPositionFuseTrigger) {
    const context: PositionFuseContext = {
      triggerType: 'speci_impact',
      cityName: trigger.cityName,
      stationIcao: trigger.stationIcao,
      eventId: trigger.eventId,
      eventSlug: trigger.eventSlug,
      evidenceKey: trigger.sourceKey,
      evidenceAt: trigger.evaluatedAt,
      evidenceRaw: JSON.stringify(trigger.snapshot),
      evidenceCodes: trigger.abnormalCodes,
      signalId: null,
      reason: trigger.reason,
      snapshot: trigger.snapshot,
      weatherSource: 'SPECI',
      localDate: trigger.localDate,
      bucketLabel: trigger.bucketLabel,
      marketLadder: trigger.marketLadder ?? null,
    }
    const current = trigger.position
    if (current.size <= EPSILON) return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    const result = await this.exitPosition(context, current)
    if (result === 'ignored') return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    return {
      positions: 1,
      completed: result === 'completed' ? 1 : 0,
      partial: result === 'partial' ? 1 : 0,
      shadow: result === 'shadow' ? 1 : 0,
    }
  }

  /** Continue an already-started fuse even when its original trigger is no longer emitted. */
  async resumeExit(exit: FuseExitRow, position: PolymarketCurrentPosition) {
    if (shouldSuppressFuseForCurrentPrice(position.curPrice)) {
      this.persistProgress(exit.id, {
        remainingSize: position.size,
        status: 'completed',
        reason: 'position_price_at_or_above_99c',
        error: null,
      })
      return 'ignored' as const
    }
    let snapshot: unknown = null
    try {
      snapshot = JSON.parse(exit.trigger_snapshot_json || 'null') as unknown
    } catch {
      snapshot = { raw: exit.trigger_snapshot_json }
    }
    return this.exitPosition({
      triggerType: exit.trigger_type,
      cityName: exit.city_name,
      stationIcao: exit.station_icao,
      eventId: exit.event_id,
      eventSlug: exit.event_slug,
      evidenceKey: exit.metar_dedupe_key,
      evidenceAt: exit.metar_observed_at,
      evidenceRaw: exit.metar_raw,
      evidenceCodes: exit.abnormal_codes.split(',').map((item) => item.trim()).filter(Boolean),
      signalId: exit.signal_id,
      reason: exit.trigger_reason || exit.reason || '恢复未完成的持仓熔断退出',
      snapshot,
      weatherSource: exit.weather_source,
      localDate: exit.local_date,
      bucketLabel: exit.bucket_label,
      marketLadder: null,
    }, position)
  }

  async completeAbsentExit(exit: FuseExitRow) {
    const preflight = await this.confirmNoOpenOrders(exit.asset_id)
    if (!preflight.confirmed) return false
    this.persistProgress(exit.id, {
      remainingSize: 0,
      status: 'completed',
      reason: 'exchange_position_absent',
      error: null,
    })
    return true
  }

  private async exitPosition(trigger: PositionFuseContext, position: PolymarketCurrentPosition) {
    if (manualTradingControlRepository.isManaged({
      conditionId: position.conditionId,
      assetId: position.asset,
    })) return 'ignored' as const

    // A NO position at 99c or above is already effectively settled in our
    // favour. This shared guard applies to both abnormal-weather and
    // three-source-condition triggers before any claim, cancellation or SELL.
    if (shouldSuppressFuseForCurrentPrice(position.curPrice)) return 'ignored' as const

    const mode = this.realOrderEnabled ? 'real' : 'shadow'
    // Three passive attempts are a lifetime budget for this event/asset exit,
    // not a budget that resets with every subsequent condition/weather update.
    const executionKey = `${mode}:${trigger.eventId}:${position.asset}`
    const marketWindow = selectFuseMarketWindow(trigger.marketLadder, position.asset)
    const triggerSnapshot = marketWindow
      ? {
          ...(trigger.snapshot && typeof trigger.snapshot === 'object' && !Array.isArray(trigger.snapshot)
            ? trigger.snapshot as Record<string, unknown>
            : { value: trigger.snapshot }),
          marketWindow,
        }
      : trigger.snapshot
    const exit = weatherPositionFuseRepository.claimExit({
      executionKey,
      eventId: trigger.eventId,
      eventSlug: trigger.eventSlug,
      stationIcao: trigger.stationIcao,
      cityName: trigger.cityName,
      metarDedupeKey: trigger.evidenceKey,
      metarObservedAt: trigger.evidenceAt,
      metarRaw: trigger.evidenceRaw,
      abnormalCodes: trigger.evidenceCodes,
      weatherSource: trigger.weatherSource ?? undefined,
      localDate: trigger.localDate ?? undefined,
      triggerType: trigger.triggerType,
      signalId: trigger.signalId,
      triggerReason: trigger.reason,
      triggerSnapshot,
      bucketLabel: trigger.bucketLabel ?? marketWindow?.centerLabel ?? undefined,
      assetId: position.asset,
      conditionId: position.conditionId,
      initialSize: position.size,
      realOrderEnabled: this.realOrderEnabled,
    })
    if (!exit) return 'ignored' as const

    // Register the independent reverse-YES workflow as soon as this process
    // owns the fuse claim. It intentionally does not wait for SELL NO: the two
    // workflows are independent after the condition trigger is persisted.
    if (trigger.triggerType === 'signal_condition_invalidated' && modelFuseReverseYesRegistrar.isEnabled()) {
      try {
        const reverse = modelFuseReverseYesRegistrar.register(exit, triggerSnapshot, this.realOrderEnabled)
        if (reverse.registered && reverse.signal?.status !== 'shadow') modelFuseReverseYesWorker.wake()
      } catch (error) {
        // Reverse entry is a derived strategy. Its persistence failure must
        // never block or replace the primary safety action of exiting NO.
        logSqliteLock('weather-position-fuse.reverse-yes-register', error)
        console.error(`[MODEL-FUSE-REVERSE-YES] registration failed exit=${exit.id}: ${errorMessage(error)}`)
      }
    }

    const triggerText = trigger.triggerType === 'signal_condition_invalidated'
      ? `三源条件失效 · ${trigger.reason}`
      : trigger.triggerType === 'speci_impact'
        ? `SPECI冲击 · ${trigger.reason}`
        : trigger.evidenceCodes.join(', ')
    const triggerLabel = trigger.triggerType === 'signal_condition_invalidated'
      ? '三源条件'
      : trigger.triggerType === 'speci_impact' ? 'SPECI冲击' : '天气'
    if (!this.realOrderEnabled) {
      this.persistProgress(exit.id, {
        remainingSize: position.size, status: 'shadow', reason: 'real_order_disabled', error: null,
      })
      return 'shadow' as const
    }

    if (manualTradingControlRepository.isManaged({ conditionId: position.conditionId, assetId: position.asset })) {
      return this.manualIntervention(exit.id, position.size)
    }

    let remaining = Math.max(0, position.size)
    try {
      // Prevent an outstanding BUY from refilling while the fuse is exiting.
      let initialCancellation: unknown = null
      let initialCancellationError: string | null = null
      try {
        initialCancellation = await cancelPolymarketTokenOrders({ tokenId: position.asset })
      } catch (error) {
        // The cancellation endpoint is not the source of truth. Continue to
        // the open-order audit before deciding whether execution is blocked.
        initialCancellationError = errorMessage(error)
      }
      const preflight = {
        ...await this.confirmNoOpenOrders(position.asset),
        initialCancellation,
        initialCancellationError,
      }
      if (!preflight.confirmed) {
        throw new Error(`SELL preflight could not confirm an empty open-order list: ${JSON.stringify(preflight.checks)}`)
      }

      for (let attempt = exit.passive_attempts + 1; attempt <= PASSIVE_ATTEMPTS && remaining > EPSILON; attempt += 1) {
        // The exchange position endpoint, not the persisted remaining_size, is
        // the source of truth for every new SELL quantity.
        const livePosition = await this.currentPosition(trigger.eventId, position.asset)
        remaining = Math.min(remaining, livePosition?.size ?? 0)
        if (remaining <= EPSILON) break
        const book = await fetchClobBook(position.asset)
        const price = sellPostOnlyPrice(book)
        if (price == null || remaining < book.minOrderSize - EPSILON) break
        const requestedSize = remaining
        const restMs = sellGtdRestDurationMs(attempt, this.passiveRestScheduleMs)
        const exchangeFacts: Record<string, unknown> = { preflight }
        exchangeFacts.restMs = restMs
        let response: unknown = exchangeFacts
        let orderId: string | null = null
        let filledSize = 0
        let attemptError: string | null = null
        // This persistent UI-controlled value is read at the last safe point.
        // Detection, event locks and audit continue, but no SELL reaches the SDK.
        if (!weatherPositionFuseRepository.getSellControl().enabled) {
          return this.pauseSell(exit.id, remaining)
        }
        if (manualTradingControlRepository.isManaged({ conditionId: position.conditionId, assetId: position.asset })) {
          return this.manualIntervention(exit.id, remaining)
        }
        try {
          const placement = await placePolymarketSellGtdOrder({
            tokenId: position.asset,
            price,
            size: requestedSize,
            expiration: Math.floor(Date.now() / 1_000) + Math.max(300, Math.ceil(restMs / 1_000) + 240),
            postOnly: true,
          })
          exchangeFacts.placement = placement
          orderId = extractOrderId(placement)
          if (!orderId) throw new Error('SELL GTD response is missing orderId')
          filledSize = filledSharesFromResponse(placement, requestedSize)
          if (filledSize < requestedSize - EPSILON) {
            await wait(restMs)
          }

          let terminal = false
          try {
            const reconciliation = await reconcilePolymarketOrder({
              orderId, tokenId: position.asset, attempts: 2, requestedShares: requestedSize,
            })
            exchangeFacts.reconciliation = reconciliation
            const state = reconciliationState(reconciliation, requestedSize)
            filledSize = Math.max(filledSize, state.filledShares)
            terminal = state.terminal
          } catch (error) {
            exchangeFacts.reconciliationError = errorMessage(error)
          }

          if (!terminal && filledSize < requestedSize - EPSILON) {
            try {
              exchangeFacts.cancellation = await cancelPolymarketOrder({ orderId })
            } catch (error) {
              // A failed/ambiguous cancellation acknowledgement is not an
              // execution verdict. The audit below decides from live facts.
              exchangeFacts.cancellationError = errorMessage(error)
            }
          }

          const verification = await this.verifySellOrder({
            eventId: trigger.eventId,
            assetId: position.asset,
            orderId,
            requestedShares: requestedSize,
            positionBefore: requestedSize,
            reconciledFilledShares: filledSize,
          })
          exchangeFacts.verification = verification
          filledSize = Math.max(filledSize, verification.filledShares)
          if (!verification.confirmedClosed) {
            remaining = Math.max(0, remaining - Math.min(requestedSize, filledSize))
            throw new Error(`SELL state remains unconfirmed after open-orders, trades and position audit${verification.error ? `: ${verification.error}` : ''}`)
          }
          remaining = Math.min(remaining, verification.remainingShares)
        } catch (error) {
          attemptError = errorMessage(error)
        }
        if (!exchangeFacts.verification) {
          // Placement may have failed before an order existed. Otherwise keep
          // the conservative requested-minus-confirmed-fill estimate until an
          // exchange audit can establish the real position.
          remaining = Math.max(0, remaining - Math.min(requestedSize, filledSize))
        }
        this.persistOrder({
          exitId: exit.id, stage: 'GTD', attempt, orderId, requestedSize, filledSize, remainingSize: remaining,
          bestBid: book.bids[0]?.price ?? null, bestAsk: book.asks[0]?.price ?? null, limitPrice: price,
          response, error: attemptError,
        })
        this.persistProgress(exit.id, {
          remainingSize: remaining, passiveAttempts: attempt,
          status: remaining <= EPSILON ? 'completed' : attemptError ? 'failed' : 'exiting',
          reason: remaining <= EPSILON ? 'passive_sell_completed' : 'passive_sell_attempted', error: attemptError,
        })
        if (attemptError) throw new Error(attemptError)
      }

      if (remaining > EPSILON) {
        const livePosition = await this.currentPosition(trigger.eventId, position.asset)
        remaining = Math.min(remaining, livePosition?.size ?? 0)
      }

      if (remaining > EPSILON) {
        const book = await fetchClobBook(position.asset)
        if (remaining < book.minOrderSize - EPSILON) {
          this.persistProgress(exit.id, {
            remainingSize: remaining,
            passiveAttempts: PASSIVE_ATTEMPTS,
            status: 'dust',
            reason: 'remaining_below_exchange_min_order_size',
            error: null,
          })
          await this.notify({
            title: `${triggerLabel}熔断剩余碎仓`,
            body: `${trigger.cityName} ${trigger.stationIcao} · ${triggerText}\nNO 剩余 ${remaining.toFixed(4)} shares，低于交易所最小下单量 ${book.minOrderSize}。`,
            group: 'weather-position-fuse',
          })
          return 'partial' as const
        }
        if (!book.bids.length) throw new Error('NO bids are empty; SELL FAK cannot execute')
        const requestedSize = remaining
        const exchangeFacts: Record<string, unknown> = {}
        let response: unknown = exchangeFacts
        let orderId: string | null = null
        let filledSize = 0
        let fakError: string | null = null
        if (!weatherPositionFuseRepository.getSellControl().enabled) {
          return this.pauseSell(exit.id, remaining)
        }
        if (manualTradingControlRepository.isManaged({ conditionId: position.conditionId, assetId: position.asset })) {
          return this.manualIntervention(exit.id, remaining)
        }
        try {
          const placement = await placePolymarketSellFakOrder({ tokenId: position.asset, shares: requestedSize })
          exchangeFacts.placement = placement
          orderId = extractOrderId(placement)
          if (!orderId) throw new Error('SELL FAK response is missing orderId')
          filledSize = filledSharesFromResponse(placement, requestedSize)
          try {
            const reconciledResponse = await reconcilePolymarketOrder({
              orderId, tokenId: position.asset, attempts: 3, requestedShares: requestedSize,
            })
            exchangeFacts.reconciliation = reconciledResponse
            const reconciled = reconciliationState(reconciledResponse, requestedSize)
            filledSize = Math.max(filledSize, reconciled.filledShares)
          } catch (error) {
            exchangeFacts.reconciliationError = errorMessage(error)
          }
          const verification = await this.verifySellOrder({
            eventId: trigger.eventId,
            assetId: position.asset,
            orderId,
            requestedShares: requestedSize,
            positionBefore: requestedSize,
            reconciledFilledShares: filledSize,
          })
          exchangeFacts.verification = verification
          filledSize = Math.max(filledSize, verification.filledShares)
          if (!verification.confirmedClosed) {
            remaining = Math.max(0, remaining - Math.min(requestedSize, filledSize))
            throw new Error(`SELL FAK state remains unconfirmed after open-orders, trades and position audit${verification.error ? `: ${verification.error}` : ''}`)
          }
          remaining = Math.min(remaining, verification.remainingShares)
        } catch (error) {
          fakError = errorMessage(error)
        }
        if (!exchangeFacts.verification) remaining = Math.max(0, remaining - Math.min(requestedSize, filledSize))
        const fakAttempt = exit.fak_attempts + 1
        this.persistOrder({
          exitId: exit.id, stage: 'FAK', attempt: fakAttempt, orderId, requestedSize, filledSize,
          remainingSize: remaining, bestBid: book.bids[0]?.price ?? null,
          bestAsk: book.asks[0]?.price ?? null, response, error: fakError,
        })
        this.persistProgress(exit.id, {
          remainingSize: remaining, passiveAttempts: PASSIVE_ATTEMPTS, fakAttempts: fakAttempt,
          status: remaining <= EPSILON ? 'completed' : 'partial',
          reason: remaining <= EPSILON ? 'fak_sell_completed' : 'fak_sell_partial', error: fakError,
        })
      }

      const completed = remaining <= EPSILON
      await this.notify({
        title: completed ? `${triggerLabel}持仓已熔断退出` : `${triggerLabel}熔断部分成交`,
        body: `${trigger.cityName} ${trigger.stationIcao} · ${triggerText}\nNO 初始 ${position.size.toFixed(2)} shares，剩余 ${remaining.toFixed(2)} shares。`,
        group: 'weather-position-fuse',
      })
      return completed ? 'completed' as const : 'partial' as const
    } catch (error) {
      const message = errorMessage(error)
      this.persistProgress(exit.id, {
        remainingSize: remaining, status: 'failed', reason: 'sell_execution_failed', error: message,
      })
      await this.notify({
        title: `${triggerLabel}持仓熔断失败`,
        body: `${trigger.cityName} ${trigger.stationIcao} · ${triggerText}\nNO 剩余 ${remaining.toFixed(2)} shares\n${message}`,
        group: 'weather-position-fuse',
      })
      return 'partial' as const
    }
  }
}

export const weatherPositionFuseExecutor = new WeatherPositionFuseExecutor()
