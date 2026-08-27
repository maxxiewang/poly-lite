import type { ArmModelFuseReverseYesInput } from '@/database/repositories/model-fuse-reverse-yes-repository'
import { modelFuseReverseYesRepository } from '@/database/repositories/model-fuse-reverse-yes-repository'
import { modelAgreementTraderRepository } from '@/database/repositories/model-agreement-trader-repository'
import type { FuseExitRow } from '@/database/repositories/weather-position-fuse-repository'
import { evaluateModelDrivenReverseYes } from './model-fuse-reverse-yes-strategy'

export type ModelFuseReverseYesConfig = {
  enabled: boolean
  entryAskCap: number
  baseShares: number
  minNotionalUsd: number
  exitMultiplier: number
}

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]
  return value == null ? fallback : ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

function numberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name])
  return Number.isFinite(parsed) ? parsed : fallback
}

export function modelFuseReverseYesConfigFromEnv(): ModelFuseReverseYesConfig {
  return {
    enabled: boolEnv('MODEL_FUSE_REVERSE_YES_ENABLED'),
    entryAskCap: numberEnv('MODEL_FUSE_REVERSE_YES_ENTRY_ASK_CAP', 0.35),
    baseShares: numberEnv('MODEL_FUSE_REVERSE_YES_BASE_SHARES', 5),
    minNotionalUsd: numberEnv('MODEL_FUSE_REVERSE_YES_MIN_NOTIONAL_USD', 1),
    exitMultiplier: numberEnv('MODEL_FUSE_REVERSE_YES_EXIT_MULTIPLIER', 2),
  }
}

export function buildModelFuseReverseYesArmInput(input: {
  exit: FuseExitRow
  snapshot: unknown
  sourceMarketExpiresAt?: string | null
  realOrderEnabled: boolean
  config: ModelFuseReverseYesConfig
}): { armInput: ArmModelFuseReverseYesInput | null; reason: string } {
  if (!input.config.enabled) {
    return { armInput: null, reason: '反向 YES 策略已关闭' }
  }
  if (input.exit.trigger_type !== 'signal_condition_invalidated') {
    return { armInput: null, reason: '不是条件熔断' }
  }
  const decision = evaluateModelDrivenReverseYes(input.snapshot)
  if (!decision.eligible) return { armInput: null, reason: decision.reason }
  const expiresAt = decision.marketExpiresAt || input.sourceMarketExpiresAt || null
  if (!expiresAt || !Number.isFinite(Date.parse(expiresAt))) {
    return { armInput: null, reason: '缺少反向 YES 对应市场的到期时间' }
  }
  if (Date.parse(expiresAt) <= Date.now() + 5 * 60_000) {
    return { armInput: null, reason: '反向 YES 对应市场已到期或距离到期不足 5 分钟' }
  }
  if (!decision.yesAssetId || !decision.noAssetId
      || decision.entryModelPredictionC == null || decision.entryModelRoundedC == null
      || decision.triggerModelPredictionC == null || decision.triggerModelRoundedC == null) {
    return { armInput: null, reason: '反向 YES 登记字段不完整' }
  }
  return {
    reason: decision.reason,
    armInput: {
      fuseExitId: input.exit.id,
      sourceSignalId: decision.sourceSignalId ?? input.exit.signal_id,
      eventId: input.exit.event_id,
      eventSlug: input.exit.event_slug,
      stationIcao: input.exit.station_icao,
      cityName: input.exit.city_name,
      localDate: input.exit.local_date,
      bucketLabel: input.exit.bucket_label || '',
      yesAssetId: decision.yesAssetId,
      noAssetId: decision.noAssetId,
      entryModelPredictionC: decision.entryModelPredictionC,
      entryModelRoundedC: decision.entryModelRoundedC,
      triggerModelPredictionC: decision.triggerModelPredictionC,
      triggerModelRoundedC: decision.triggerModelRoundedC,
      modelPredictionRoute: decision.modelPredictionRoute,
      triggerSnapshot: input.snapshot,
      entryAskCap: input.config.entryAskCap,
      baseShares: input.config.baseShares,
      minNotionalUsd: input.config.minNotionalUsd,
      exitMultiplier: input.config.exitMultiplier,
      marketExpiresAt: expiresAt,
      shadow: !input.realOrderEnabled,
      reason: decision.reason,
    },
  }
}

export class ModelFuseReverseYesRegistrar {
  constructor(private readonly config = modelFuseReverseYesConfigFromEnv()) {}

  isEnabled() {
    return this.config.enabled
  }

  register(exit: FuseExitRow, snapshot: unknown, realOrderEnabled: boolean) {
    if (!this.config.enabled) {
      return { registered: false, signal: null, reason: '反向 YES 策略已关闭' }
    }
    const decision = evaluateModelDrivenReverseYes(snapshot)
    const sourceSignalId = decision.sourceSignalId ?? exit.signal_id
    const sourceMarketExpiresAt = sourceSignalId
      ? modelAgreementTraderRepository.getSignal(sourceSignalId)?.expires_at ?? null
      : null
    const built = buildModelFuseReverseYesArmInput({
      exit,
      snapshot,
      sourceMarketExpiresAt,
      realOrderEnabled,
      config: this.config,
    })
    if (!built.armInput) return { registered: false, signal: null, reason: built.reason }
    const signal = modelFuseReverseYesRepository.arm(built.armInput)
    return { registered: Boolean(signal), signal: signal ?? null, reason: built.reason }
  }
}

export const modelFuseReverseYesRegistrar = new ModelFuseReverseYesRegistrar()
