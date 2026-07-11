import { metarTraderRepository } from '@/database/repositories/metar-trader-repository'
import { placePolymarketFakOrder } from '@/services/polymarket/fak-order-client'
import type { MetarNoOrderCandidate } from './metar-market-candidates'

export type MetarFakExecutionInput = {
  cityId: number
  cityName: string
  candidate: MetarNoOrderCandidate
  getCurrentNoAsk: (assetId: string) => number | null
}

type MetarFakConfig = {
  realOrderEnabled: boolean
  notionalUsd: number
  maxSpendUsd: number
  maxNoAsk: number
}

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase()
  if (!value) return fallback
  return value === '1' || value === 'true' || value === 'yes' || value === 'on'
}

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isFinite(value) ? value : fallback
}

function executionConfig(): MetarFakConfig {
  return {
    // Both switches must be enabled so adding this strategy cannot bypass the global kill switch.
    realOrderEnabled: boolEnv('WEATHER_SHADOW_REAL_ORDER_ENABLED') && boolEnv('WEATHER_SHADOW_METAR_REAL_ORDER_ENABLED'),
    notionalUsd: numberEnv('WEATHER_SHADOW_METAR_ORDER_USD', 1),
    maxSpendUsd: numberEnv('WEATHER_SHADOW_METAR_MAX_SPEND_USD', 1.05),
    maxNoAsk: numberEnv('WEATHER_SHADOW_METAR_MAX_NO_ASK', 0.98),
  }
}

function validAsk(value: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0 && value <= 1
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.stack || error.message : String(error)
}

export async function executeMetarFakCandidate(input: MetarFakExecutionInput) {
  const config = executionConfig()
  const { candidate } = input
  const executionKey = `metar:${candidate.observation.dedupeKey}:${candidate.line.noAssetId}`
  const claimed = metarTraderRepository.claimExecution({
    executionKey,
    cityId: input.cityId,
    cityName: input.cityName,
    eventSlug: candidate.line.eventSlug,
    bucketLabel: candidate.bucket.label,
    tokenId: candidate.line.noAssetId,
    metarDedupeKey: candidate.observation.dedupeKey,
    metarObservedAt: candidate.observation.observedAt,
    metarRaw: candidate.observation.raw,
    observedAsk: candidate.line.noBestAsk,
    noAskCap: config.maxNoAsk,
    notionalUsd: config.notionalUsd,
    maxSpendUsd: config.maxSpendUsd,
  })
  if (!claimed) return { executionKey, status: 'duplicate' as const }

  if (candidate.status !== 'eligible') {
    metarTraderRepository.updateExecution(executionKey, {
      status: 'skipped',
      reason: `candidate_${candidate.reason ?? 'blocked'}`,
    })
    return { executionKey, status: 'skipped' as const, reason: candidate.reason ?? 'blocked' }
  }

  const currentAsk = input.getCurrentNoAsk(candidate.line.noAssetId)
  if (!validAsk(currentAsk)) {
    metarTraderRepository.updateExecution(executionKey, {
      status: 'skipped',
      reason: 'current_no_ask_missing_or_invalid',
      observedAsk: currentAsk,
    })
    return { executionKey, status: 'skipped' as const, reason: 'current_no_ask_missing_or_invalid' }
  }
  if (currentAsk > config.maxNoAsk) {
    metarTraderRepository.updateExecution(executionKey, {
      status: 'skipped',
      reason: 'current_no_ask_above_cap',
      observedAsk: currentAsk,
    })
    return { executionKey, status: 'skipped' as const, reason: 'current_no_ask_above_cap' }
  }
  if (!Number.isFinite(config.notionalUsd) || config.notionalUsd <= 0 || !Number.isFinite(config.maxSpendUsd) || config.maxSpendUsd < config.notionalUsd) {
    metarTraderRepository.updateExecution(executionKey, {
      status: 'skipped',
      reason: 'metar_order_config_invalid',
      observedAsk: currentAsk,
    })
    return { executionKey, status: 'skipped' as const, reason: 'metar_order_config_invalid' }
  }
  if (!config.realOrderEnabled) {
    metarTraderRepository.updateExecution(executionKey, {
      status: 'skipped',
      reason: 'metar_real_order_disabled',
      observedAsk: currentAsk,
    })
    return { executionKey, status: 'skipped' as const, reason: 'metar_real_order_disabled' }
  }

  try {
    const response = await placePolymarketFakOrder({
      tokenId: candidate.line.noAssetId,
      amount: config.notionalUsd,
      maxSpend: config.maxSpendUsd,
    })
    metarTraderRepository.updateExecution(executionKey, {
      status: 'submitted',
      reason: 'place_metar_fak_order_ok',
      observedAsk: currentAsk,
      response,
    })
    return { executionKey, status: 'submitted' as const, response }
  } catch (error) {
    const message = errorMessage(error)
    metarTraderRepository.updateExecution(executionKey, {
      status: 'failed',
      reason: 'place_metar_fak_order_failed',
      observedAsk: currentAsk,
      error: message,
    })
    return { executionKey, status: 'failed' as const, error: message }
  }
}
