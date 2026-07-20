import { hkoTemperatureRepository } from '@/database/repositories/hko-temperature-repository'
import { placePolymarketFakOrder } from '@/services/polymarket/fak-order-client'
import type { HkoTemperatureReading } from './types'
import type { HkoMarketKind, HkoTemperatureMarketFeed } from './hko-temperature-market-feed'

type HkoTemperatureExecutionConfig = { realOrderEnabled: boolean; notionalUsd: number; maxSpendUsd: number; maxNoAsk: number }
function boolEnv(name: string, fallback = false) { const value = process.env[name]?.trim().toLowerCase(); return value ? ['1', 'true', 'yes', 'on'].includes(value) : fallback }
function numberEnv(name: string, fallback: number) { const value = Number(process.env[name]); return Number.isFinite(value) ? value : fallback }
function executionConfig(): HkoTemperatureExecutionConfig {
  return {
    realOrderEnabled: boolEnv('HKO_TEMPERATURE_REAL_ORDER_ENABLED'),
    notionalUsd: numberEnv('HKO_TEMPERATURE_ORDER_USD', 1),
    maxSpendUsd: numberEnv('HKO_TEMPERATURE_MAX_SPEND_USD', 1.05),
    maxNoAsk: numberEnv('HKO_TEMPERATURE_MAX_NO_ASK', 0.99),
  }
}
function errorMessage(error: unknown) { return error instanceof Error ? error.stack || error.message : String(error) }
function marketDate(sourceReadingAtHkt: string) { return sourceReadingAtHkt.slice(0, 10) }
function targetBucket(kind: HkoMarketKind, observedTemperature: number) { const bucket = Math.floor(observedTemperature); return kind === 'highest' ? bucket - 1 : bucket + 1 }

async function executeCandidate(input: { kind: HkoMarketKind; observedTemperature: number; reading: HkoTemperatureReading; feed: HkoTemperatureMarketFeed }) {
  const config = executionConfig()
  const bucket = targetBucket(input.kind, input.observedTemperature)
  if (bucket < -50 || bucket > 80) return { status: 'skipped' as const, reason: 'target_bucket_out_of_range' }
  const line = input.feed.getLine(input.kind, bucket)
  const ask = line ? input.feed.getNoBestAsk(line.noAssetId) : null
  const key = `hko:${marketDate(input.reading.sourceReadingAtHkt)}:${input.kind}:${bucket}`
  const claimed = hkoTemperatureRepository.claimExecution({
    executionKey: key,
    marketDateHkt: marketDate(input.reading.sourceReadingAtHkt),
    marketKind: input.kind,
    targetBucket: bucket,
    sourceReadingAtHkt: input.reading.sourceReadingAtHkt,
    observedTemperature: input.observedTemperature,
    eventSlug: line?.eventSlug ?? null,
    tokenId: line?.noAssetId ?? null,
    observedNoAsk: ask,
    noAskCap: config.maxNoAsk,
    notionalUsd: config.notionalUsd,
    maxSpendUsd: config.maxSpendUsd,
  })
  if (!claimed) return { status: 'duplicate' as const, executionKey: key }
  if (!line) {
    hkoTemperatureRepository.updateExecution(key, { status: 'skipped', reason: 'hko_target_market_not_ready' })
    return { status: 'skipped' as const, executionKey: key, reason: 'hko_target_market_not_ready' }
  }
  if (ask == null || !Number.isFinite(ask) || ask <= 0 || ask >= 1) {
    hkoTemperatureRepository.updateExecution(key, { status: 'skipped', reason: 'hko_current_no_ask_missing_or_invalid', observedNoAsk: ask })
    return { status: 'skipped' as const, executionKey: key, reason: 'hko_current_no_ask_missing_or_invalid' }
  }
  if (ask >= config.maxNoAsk) {
    hkoTemperatureRepository.updateExecution(key, { status: 'skipped', reason: 'hko_current_no_ask_at_or_above_cap', observedNoAsk: ask })
    return { status: 'skipped' as const, executionKey: key, reason: 'hko_current_no_ask_at_or_above_cap' }
  }
  if (!Number.isFinite(config.notionalUsd) || config.notionalUsd <= 0 || !Number.isFinite(config.maxSpendUsd) || config.maxSpendUsd < config.notionalUsd) {
    hkoTemperatureRepository.updateExecution(key, { status: 'skipped', reason: 'hko_order_config_invalid', observedNoAsk: ask })
    return { status: 'skipped' as const, executionKey: key, reason: 'hko_order_config_invalid' }
  }
  if (!config.realOrderEnabled) {
    hkoTemperatureRepository.updateExecution(key, { status: 'skipped', reason: 'hko_real_order_disabled', observedNoAsk: ask })
    return { status: 'skipped' as const, executionKey: key, reason: 'hko_real_order_disabled' }
  }
  try {
    const response = await placePolymarketFakOrder({ tokenId: line.noAssetId, amount: config.notionalUsd, maxSpend: config.maxSpendUsd })
    hkoTemperatureRepository.updateExecution(key, { status: 'submitted', reason: 'place_hko_temperature_fak_order_ok', observedNoAsk: ask, response })
    return { status: 'submitted' as const, executionKey: key, response }
  } catch (error) {
    const message = errorMessage(error)
    hkoTemperatureRepository.updateExecution(key, { status: 'failed', reason: 'place_hko_temperature_fak_order_failed', observedNoAsk: ask, error: message })
    return { status: 'failed' as const, executionKey: key, error: message }
  }
}

export async function executeHkoTemperatureCandidates(input: { reading: HkoTemperatureReading; feed: HkoTemperatureMarketFeed }) {
  const candidates: Array<{ kind: HkoMarketKind; observedTemperature: number }> = []
  if (input.reading.maxTemperature != null) candidates.push({ kind: 'highest', observedTemperature: input.reading.maxTemperature })
  if (input.reading.minTemperature != null) candidates.push({ kind: 'lowest', observedTemperature: input.reading.minTemperature })
  return Promise.all(candidates.map((candidate) => executeCandidate({ ...candidate, reading: input.reading, feed: input.feed })))
}
