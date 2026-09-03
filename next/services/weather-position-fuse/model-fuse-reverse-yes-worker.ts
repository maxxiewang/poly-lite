import {
  modelFuseReverseYesRepository,
  type ModelFuseReverseYesSignalRow,
} from '@/database/repositories/model-fuse-reverse-yes-repository'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'
import { ModelFuseReverseYesEntryExecutor } from './model-fuse-reverse-yes-entry-executor'
import { ModelFuseReverseYesExitExecutor } from './model-fuse-reverse-yes-exit-executor'
import { modelFuseReverseYesConfigFromEnv } from './model-fuse-reverse-yes-registrar'

function numberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name])
  return Number.isFinite(parsed) ? parsed : fallback
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export type ModelFuseReverseYesWorkerStatus = {
  running: boolean
  lastTickAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  processed: number
}

export class ModelFuseReverseYesWorker {
  private readonly workerId = `reverse-yes:${process.pid}:${Math.random().toString(36).slice(2, 10)}`
  private readonly pollIntervalMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  private tickInFlight = false
  private wakeScheduled = false
  private readonly enabled: boolean
  private status: ModelFuseReverseYesWorkerStatus = {
    running: false,
    lastTickAt: null,
    lastSuccessAt: null,
    lastError: null,
    processed: 0,
  }

  constructor(
    private readonly entryExecutor = new ModelFuseReverseYesEntryExecutor(),
    private readonly exitExecutor = new ModelFuseReverseYesExitExecutor(),
    pollIntervalMs = numberEnv('MODEL_FUSE_REVERSE_YES_POLL_INTERVAL_MS', 2_000),
    enabled = modelFuseReverseYesConfigFromEnv().enabled,
  ) {
    this.pollIntervalMs = Math.max(1_000, pollIntervalMs)
    this.enabled = enabled
  }

  start() {
    if (!this.enabled || this.status.running) return
    modelFuseReverseYesRepository.ensureTables()
    this.status.running = true
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.pollIntervalMs)
  }

  stop() {
    this.status.running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  wake() {
    if (!this.status.running || this.wakeScheduled) return
    this.wakeScheduled = true
    setImmediate(() => {
      this.wakeScheduled = false
      void this.tick()
    })
  }

  getStatus() {
    return { ...this.status }
  }

  private async tick() {
    if (!this.status.running || this.tickInFlight) return
    this.tickInFlight = true
    this.status.lastTickAt = new Date().toISOString()
    try {
      const excludedNoAssetIds = manualTradingControlRepository.listManaged().map((control) => control.asset_id)
      const signals = modelFuseReverseYesRepository.claimActionable(this.workerId, 5, 45, excludedNoAssetIds)
      for (const signal of signals) {
        try {
          await this.processSignal(signal)
          this.status.processed += 1
        } catch (error) {
          const message = errorMessage(error)
          this.status.lastError = message
          // An exchange request that made it into a submitting state is
          // deliberately not retried without an exchange order id. The entry
          // and exit executors persist that ambiguity as failed themselves.
          const latest = modelFuseReverseYesRepository.get(signal.id)
          if (latest && latest.status !== 'entry_submitting' && latest.status !== 'exit_submitting') {
            modelFuseReverseYesRepository.updateSignal(signal.id, {
              status: latest.status,
              error: message,
              next_action_at: new Date(Date.now() + Math.max(5_000, this.pollIntervalMs)).toISOString(),
            })
          }
          console.error('[MODEL-FUSE-REVERSE-YES] signal processing failed', { signalId: signal.id, error })
        } finally {
          modelFuseReverseYesRepository.releaseLease(signal.id, this.workerId)
        }
      }
      this.status.lastSuccessAt = new Date().toISOString()
      if (!signals.length) this.status.lastError = null
    } catch (error) {
      this.status.lastError = errorMessage(error)
      console.error('[MODEL-FUSE-REVERSE-YES] worker tick failed', error)
    } finally {
      this.tickInFlight = false
    }
  }

  private async processSignal(signal: ModelFuseReverseYesSignalRow) {
    if (signal.status === 'entry_submitting') return this.recoverSubmitting(signal, 'entry_buy', 'entry_live')
    if (signal.status === 'exit_submitting') return this.recoverSubmitting(signal, 'exit_sell', 'exit_live')
    if (signal.status === 'armed' || signal.status === 'blocked' || signal.status === 'entry_live') {
      const result = await this.entryExecutor.process(signal)
      if (result === 'filled') {
        const filled = modelFuseReverseYesRepository.get(signal.id)
        if (filled?.status === 'entry_filled') return this.exitExecutor.process(filled)
      }
      return result
    }
    if (signal.status === 'entry_filled' || signal.status === 'exit_live') {
      return this.exitExecutor.process(signal)
    }
    return 'ignored' as const
  }

  private recoverSubmitting(
    signal: ModelFuseReverseYesSignalRow,
    leg: 'entry_buy' | 'exit_sell',
    liveStatus: 'entry_live' | 'exit_live',
  ) {
    const order = modelFuseReverseYesRepository.latestOrder(signal.id, leg)
    if (order?.exchange_order_id) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: liveStatus,
        reason: `reverse_yes_${leg}_recovered_with_exchange_id`,
        error: null,
        next_action_at: new Date().toISOString(),
      })
      return 'recovered' as const
    }
    modelFuseReverseYesRepository.updateSignal(signal.id, {
      status: 'failed',
      reason: `reverse_yes_${leg}_submission_ambiguous_after_restart`,
      error: '进程在下单响应持久化前中断，缺少交易所订单号；停止自动重试以避免重复订单',
      next_action_at: null,
    })
    return 'failed' as const
  }
}

export const modelFuseReverseYesWorker = new ModelFuseReverseYesWorker()
