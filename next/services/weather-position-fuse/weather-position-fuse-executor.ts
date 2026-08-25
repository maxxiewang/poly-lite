import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'
import { sendBarkNotification } from '@/services/notifications/bark-notifier'
import {
  cancelPolymarketOrder,
  cancelPolymarketTokenOrders,
  placePolymarketSellFakOrder,
  placePolymarketSellGtdOrder,
  reconcilePolymarketOrder,
} from '@/services/polymarket/fak-order-client'
import type { AbnormalWeatherMatch } from './abnormal-weather'
import { fetchClobBook, sellPostOnlyPrice } from './clob-book-client'
import { fetchNoPositionsForEvent, type PolymarketCurrentPosition } from './polymarket-position-client'
import { shouldSuppressConditionFuseForCurrentPrice } from './three-source-condition'

const EPSILON = 0.000_001
const PASSIVE_ATTEMPTS = 3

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
  signalId: number
  assetId: string
  maxPositionSize: number
  sourceKey: string
  evaluatedAt: string
  reason: string
  snapshot: unknown
}

type PositionFuseContext = {
  triggerType: 'abnormal_weather' | 'signal_condition_invalidated'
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
}

class WeatherPositionFuseExecutor {
  private readonly realOrderEnabled = boolEnv('WEATHER_POSITION_FUSE_REAL_ORDER_ENABLED')
  private readonly passiveRestMs = Math.max(1_000, numberEnv('WEATHER_POSITION_FUSE_GTD_REST_MS', 15_000))
  private readonly wallet = (process.env.POLYMARKET_FUNDER_ADDRESS || process.env.POLYMARKET_WALLET_ADDRESS || '').trim()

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
      enforced: this.realOrderEnabled,
    })
    const context: PositionFuseContext = {
      triggerType: 'abnormal_weather',
      cityName: trigger.cityName,
      stationIcao: trigger.stationIcao,
      eventId: trigger.eventId,
      eventSlug: trigger.eventSlug,
      evidenceKey: trigger.evidence.dedupeKey,
      evidenceAt: trigger.evidence.observedAt,
      evidenceRaw: trigger.evidence.raw,
      evidenceCodes: trigger.evidence.abnormal.map((item) => item.token),
      signalId: null,
      reason: `${trigger.sourceType === 'TAF' ? '机场 TAF 预报' : '机场实况'}出现异常天气：${trigger.evidence.abnormal.map((item) => item.token).join(', ')}`,
      snapshot: {
        triggerType: 'abnormal_weather',
        sourceType: trigger.sourceType,
        evidence: trigger.evidence,
      },
      weatherSource: trigger.sourceType,
      localDate: trigger.localDate,
    }
    const positions = await fetchNoPositionsForEvent(this.wallet, trigger.eventId)
    if (!positions.length) return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    let completed = 0
    let partial = 0
    let shadow = 0
    for (const position of positions) {
      const result = await this.exitPosition(context, position)
      if (result === 'completed') completed += 1
      else if (result === 'shadow') shadow += 1
      else if (result === 'partial') partial += 1
    }
    return { positions: positions.length, completed, partial, shadow }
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
      localDate: null,
    }
    const positions = await fetchNoPositionsForEvent(this.wallet, trigger.eventId)
    const current = positions.find((position) => position.asset === trigger.assetId)
    if (!current) return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    // At 99c or above, the held NO is already effectively resolved in our
    // favour. Do not create a fuse record, cancel orders or spend fees/slippage
    // trying to exit a position with only negligible remaining upside.
    if (shouldSuppressConditionFuseForCurrentPrice(current.curPrice)) {
      return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    }
    const managedSize = Math.min(current.size, Math.max(0, trigger.maxPositionSize))
    if (managedSize <= EPSILON) return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    const result = await this.exitPosition(context, { ...current, size: managedSize })
    if (result === 'ignored') return { positions: 0, completed: 0, partial: 0, shadow: 0 }
    return {
      positions: 1,
      completed: result === 'completed' ? 1 : 0,
      partial: result === 'partial' ? 1 : 0,
      shadow: result === 'shadow' ? 1 : 0,
    }
  }

  private async exitPosition(trigger: PositionFuseContext, position: PolymarketCurrentPosition) {
    const mode = this.realOrderEnabled ? 'real' : 'shadow'
    // Three passive attempts are a lifetime budget for this event/asset exit,
    // not a budget that resets with every subsequent METAR report.
    const executionKey = `${mode}:${trigger.eventId}:${position.asset}`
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
      triggerSnapshot: trigger.snapshot,
      assetId: position.asset,
      conditionId: position.conditionId,
      initialSize: position.size,
      realOrderEnabled: this.realOrderEnabled,
    })
    if (!exit) return 'ignored' as const

    const triggerText = trigger.triggerType === 'signal_condition_invalidated'
      ? `三源条件失效 · ${trigger.reason}`
      : trigger.evidenceCodes.join(', ')
    if (!this.realOrderEnabled) {
      weatherPositionFuseRepository.setProgress(exit.id, {
        remainingSize: position.size, status: 'shadow', reason: 'real_order_disabled', error: null,
      })
      return 'shadow' as const
    }

    let remaining = Math.max(0, position.size)
    try {
      // Prevent an outstanding BUY from refilling while the fuse is exiting.
      await cancelPolymarketTokenOrders({ tokenId: position.asset })

      for (let attempt = exit.passive_attempts + 1; attempt <= PASSIVE_ATTEMPTS && remaining > EPSILON; attempt += 1) {
        const book = await fetchClobBook(position.asset)
        const price = sellPostOnlyPrice(book)
        if (price == null || remaining < book.minOrderSize - EPSILON) break
        const requestedSize = remaining
        let response: unknown = null
        let orderId: string | null = null
        let filledSize = 0
        let attemptError: string | null = null
        try {
          response = await placePolymarketSellGtdOrder({
            tokenId: position.asset,
            price,
            size: requestedSize,
            expiration: Math.floor(Date.now() / 1_000) + Math.max(300, Math.ceil(this.passiveRestMs / 1_000) + 240),
            postOnly: true,
          })
          orderId = extractOrderId(response)
          if (!orderId) throw new Error('SELL GTD response is missing orderId')
          filledSize = filledSharesFromResponse(response, requestedSize)
          if (filledSize < requestedSize - EPSILON) {
            await wait(this.passiveRestMs)
            let beforeCancel = reconciliationState(await reconcilePolymarketOrder({
              orderId, tokenId: position.asset, attempts: 2, requestedShares: requestedSize,
            }), requestedSize)
            filledSize = Math.max(filledSize, beforeCancel.filledShares)
            if (beforeCancel.isOpen) {
              await cancelPolymarketOrder({ orderId })
              const afterCancel = reconciliationState(await reconcilePolymarketOrder({
                orderId, tokenId: position.asset, attempts: 3, requestedShares: requestedSize,
              }), requestedSize)
              filledSize = Math.max(filledSize, afterCancel.filledShares)
              beforeCancel = afterCancel
            }
            if (beforeCancel.isOpen || (!beforeCancel.terminal && filledSize < requestedSize - EPSILON)) {
              throw new Error('SELL GTD terminal state could not be confirmed after cancellation')
            }
          }
        } catch (error) {
          attemptError = errorMessage(error)
        }
        remaining = Math.max(0, remaining - Math.min(requestedSize, filledSize))
        weatherPositionFuseRepository.recordOrder({
          exitId: exit.id, stage: 'GTD', attempt, orderId, requestedSize, filledSize, remainingSize: remaining,
          bestBid: book.bids[0]?.price ?? null, bestAsk: book.asks[0]?.price ?? null, limitPrice: price,
          response, error: attemptError,
        })
        weatherPositionFuseRepository.setProgress(exit.id, {
          remainingSize: remaining, passiveAttempts: attempt,
          status: remaining <= EPSILON ? 'completed' : attemptError ? 'failed' : 'exiting',
          reason: remaining <= EPSILON ? 'passive_sell_completed' : 'passive_sell_attempted', error: attemptError,
        })
        if (attemptError) throw new Error(attemptError)
      }

      if (remaining > EPSILON) {
        const book = await fetchClobBook(position.asset)
        if (remaining < book.minOrderSize - EPSILON) {
          weatherPositionFuseRepository.setProgress(exit.id, {
            remainingSize: remaining,
            passiveAttempts: PASSIVE_ATTEMPTS,
            status: 'dust',
            reason: 'remaining_below_exchange_min_order_size',
            error: null,
          })
          await sendBarkNotification({
            title: trigger.triggerType === 'signal_condition_invalidated' ? '三源条件熔断剩余碎仓' : '天气持仓熔断剩余碎仓',
            body: `${trigger.cityName} ${trigger.stationIcao} · ${triggerText}\nNO 剩余 ${remaining.toFixed(4)} shares，低于交易所最小下单量 ${book.minOrderSize}。`,
            group: 'weather-position-fuse',
          })
          return 'partial' as const
        }
        if (!book.bids.length) throw new Error('NO bids are empty; SELL FAK cannot execute')
        const requestedSize = remaining
        let response: unknown = null
        let orderId: string | null = null
        let filledSize = 0
        let fakError: string | null = null
        try {
          response = await placePolymarketSellFakOrder({ tokenId: position.asset, shares: requestedSize })
          orderId = extractOrderId(response)
          filledSize = filledSharesFromResponse(response, requestedSize)
          if (orderId && filledSize < requestedSize - EPSILON) {
            const reconciled = reconciliationState(await reconcilePolymarketOrder({
              orderId, tokenId: position.asset, attempts: 3, requestedShares: requestedSize,
            }), requestedSize)
            filledSize = Math.max(filledSize, reconciled.filledShares)
          }
        } catch (error) {
          fakError = errorMessage(error)
        }
        remaining = Math.max(0, remaining - Math.min(requestedSize, filledSize))
        const fakAttempt = exit.fak_attempts + 1
        weatherPositionFuseRepository.recordOrder({
          exitId: exit.id, stage: 'FAK', attempt: fakAttempt, orderId, requestedSize, filledSize,
          remainingSize: remaining, bestBid: book.bids[0]?.price ?? null,
          bestAsk: book.asks[0]?.price ?? null, response, error: fakError,
        })
        weatherPositionFuseRepository.setProgress(exit.id, {
          remainingSize: remaining, passiveAttempts: PASSIVE_ATTEMPTS, fakAttempts: fakAttempt,
          status: remaining <= EPSILON ? 'completed' : 'partial',
          reason: remaining <= EPSILON ? 'fak_sell_completed' : 'fak_sell_partial', error: fakError,
        })
      }

      const completed = remaining <= EPSILON
      await sendBarkNotification({
        title: trigger.triggerType === 'signal_condition_invalidated'
          ? completed ? '三源条件持仓已熔断退出' : '三源条件熔断部分成交'
          : completed ? '天气持仓已熔断退出' : '天气持仓熔断部分成交',
        body: `${trigger.cityName} ${trigger.stationIcao} · ${triggerText}\nNO 初始 ${position.size.toFixed(2)} shares，剩余 ${remaining.toFixed(2)} shares。`,
        group: 'weather-position-fuse',
      })
      return completed ? 'completed' as const : 'partial' as const
    } catch (error) {
      const message = errorMessage(error)
      weatherPositionFuseRepository.setProgress(exit.id, {
        remainingSize: remaining, status: 'failed', reason: 'sell_execution_failed', error: message,
      })
      await sendBarkNotification({
        title: trigger.triggerType === 'signal_condition_invalidated' ? '三源条件持仓熔断失败' : '天气持仓熔断失败',
        body: `${trigger.cityName} ${trigger.stationIcao} · ${triggerText}\nNO 剩余 ${remaining.toFixed(2)} shares\n${message}`,
        group: 'weather-position-fuse',
      })
      return 'partial' as const
    }
  }
}

export const weatherPositionFuseExecutor = new WeatherPositionFuseExecutor()
