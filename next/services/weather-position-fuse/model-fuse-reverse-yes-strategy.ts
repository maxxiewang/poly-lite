import { roundedTargetForBucket } from '@/services/model-agreement-trader/model-agreement-trader-worker'
import type { ClobBook } from './clob-book-client'

const EPSILON = 0.000_001

type TriggerSnapshot = {
  linkedSignal?: {
    id?: number | null
    modelPredictionC?: number | null
    modelRoundedTemperatureC?: number | null
    expiresAt?: string | null
  } | null
  current?: {
    modelPredictionC?: number | null
    modelRoundedTemperatureC?: number | null
    modelPredictionRoute?: string | null
    condition?: {
      floorTemperatureC?: number | null
      bucketUpperExclusive?: number | null
      marketUnit?: 'C' | 'F' | null
    } | null
  } | null
  market?: {
    yesAssetId?: string | null
    noAssetId?: string | null
  } | null
}

export type ModelDrivenReverseYesDecision = {
  eligible: boolean
  reason: string
  sourceSignalId: number | null
  yesAssetId: string | null
  noAssetId: string | null
  entryModelPredictionC: number | null
  entryModelRoundedC: number | null
  triggerModelPredictionC: number | null
  triggerModelRoundedC: number | null
  modelPredictionRoute: string | null
  marketExpiresAt: string | null
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function evaluateModelDrivenReverseYes(snapshot: unknown): ModelDrivenReverseYesDecision {
  const parsed = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
    ? snapshot as TriggerSnapshot
    : null
  const entryRaw = parsed?.linkedSignal?.modelPredictionC ?? null
  const entryRounded = parsed?.linkedSignal?.modelRoundedTemperatureC ?? null
  const currentRaw = parsed?.current?.modelPredictionC ?? null
  const currentRounded = parsed?.current?.modelRoundedTemperatureC ?? null
  const floor = parsed?.current?.condition?.floorTemperatureC ?? null
  const upperExclusive = parsed?.current?.condition?.bucketUpperExclusive ?? null
  const unit = parsed?.current?.condition?.marketUnit ?? null
  const yesAssetId = parsed?.market?.yesAssetId?.trim() || null
  const noAssetId = parsed?.market?.noAssetId?.trim() || null
  const base = {
    sourceSignalId: finite(parsed?.linkedSignal?.id) ? parsed!.linkedSignal!.id! : null,
    yesAssetId,
    noAssetId,
    entryModelPredictionC: finite(entryRaw) ? entryRaw : null,
    entryModelRoundedC: finite(entryRounded) ? entryRounded : null,
    triggerModelPredictionC: finite(currentRaw) ? currentRaw : null,
    triggerModelRoundedC: finite(currentRounded) ? currentRounded : null,
    modelPredictionRoute: parsed?.current?.modelPredictionRoute?.trim() || null,
    marketExpiresAt: parsed?.linkedSignal?.expiresAt?.trim() || null,
  }
  if (!yesAssetId || !noAssetId) return { eligible: false, reason: '反向 YES 缺少同档 YES/NO asset', ...base }
  if (!finite(entryRaw) || !finite(currentRaw) || !finite(entryRounded) || !finite(currentRounded)) {
    return { eligible: false, reason: '缺少开仓或熔断时模型主路原始预测', ...base }
  }
  if (!finite(floor) || !finite(upperExclusive) || !unit) {
    return { eligible: false, reason: '条件熔断快照缺少温度档边界', ...base }
  }
  if (currentRaw >= entryRaw - EPSILON) {
    return { eligible: false, reason: '模型主路没有相对开仓时下移', ...base }
  }
  if (Math.abs(floor - currentRounded) > EPSILON) {
    return { eligible: false, reason: '模型主路不是本次三源保守下限的触发源', ...base }
  }
  const entryMarketBucket = roundedTargetForBucket(entryRaw, unit)
  const currentMarketBucket = roundedTargetForBucket(currentRaw, unit)
  if (entryMarketBucket < upperExclusive - EPSILON) {
    return { eligible: false, reason: '开仓时模型主路已经进入持仓档，无法认定为后续下移', ...base }
  }
  if (currentMarketBucket >= upperExclusive - EPSILON) {
    return { eligible: false, reason: '当前模型主路尚未进入持仓温度档', ...base }
  }
  return {
    eligible: true,
    reason: `模型主路由 ${entryRaw}°C 下移至 ${currentRaw}°C，并进入持仓温度档`,
    ...base,
  }
}

function tickDecimals(tickSize: number) {
  const text = tickSize.toString()
  return text.includes('.') ? Math.min(6, text.split('.')[1].length) : 0
}

export function buyPostOnlyPrice(book: Pick<ClobBook, 'bids' | 'asks' | 'tickSize'>) {
  const ask = book.asks[0]?.price ?? null
  if (ask == null) return null
  const bid = book.bids[0]?.price ?? null
  const requested = bid == null ? ask - book.tickSize : bid + book.tickSize
  const restingCeiling = ask - book.tickSize
  const raw = Math.min(requested, restingCeiling)
  const price = Number((Math.floor((raw + EPSILON) / book.tickSize) * book.tickSize).toFixed(tickDecimals(book.tickSize)))
  return price > 0 && price < 1 ? price : null
}

export function reverseYesAskAllowed(bestAsk: number | null, cap = 0.35) {
  return bestAsk != null && Number.isFinite(bestAsk) && bestAsk > 0 && bestAsk < cap - EPSILON
}

export function reverseYesOrderShares(limitPrice: number, baseShares = 5, minNotionalUsd = 1) {
  if (!Number.isFinite(limitPrice) || limitPrice <= 0 || limitPrice >= 1) throw new Error(`Invalid reverse YES price: ${limitPrice}`)
  if (!Number.isFinite(baseShares) || baseShares <= 0) throw new Error(`Invalid reverse YES base shares: ${baseShares}`)
  if (!Number.isFinite(minNotionalUsd) || minNotionalUsd <= 0) throw new Error(`Invalid reverse YES minimum notional: ${minNotionalUsd}`)
  if (baseShares * limitPrice >= minNotionalUsd - EPSILON) return baseShares
  return Math.ceil((minNotionalUsd / limitPrice) * 100) / 100
}

export function reverseYesExitLimitPrice(entryAveragePrice: number, tickSize: number, multiplier = 2) {
  if (!Number.isFinite(entryAveragePrice) || entryAveragePrice <= 0 || entryAveragePrice >= 1) return null
  if (!Number.isFinite(tickSize) || tickSize <= 0) return null
  if (!Number.isFinite(multiplier) || multiplier <= 0) return null
  const raw = entryAveragePrice * multiplier
  const price = Number((Math.ceil((raw - EPSILON) / tickSize) * tickSize).toFixed(tickDecimals(tickSize)))
  return price > 0 && price < 1 ? price : null
}
