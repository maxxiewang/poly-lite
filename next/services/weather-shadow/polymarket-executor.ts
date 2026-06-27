import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import path from 'node:path'
import { weatherShadowRepository } from '@/database/repositories/weather-shadow-repository'
import type { WeatherShadowSignalInput } from './types'

type OrderRequest = {
  tokenId: string
  amount: number
  maxSpend: number
  orderType: 'FAK' | 'FOK'
}

type ExecutionConfig = {
  executeEarly: boolean
  executeFormal: boolean
  executeFlashCrash: boolean
  notionalUsd: number
  maxSpendUsd: number
  orderType: 'FAK' | 'FOK'
  earlyMaxPrice: number
  formalMaxPrice: number
  flashCrashMaxPrice: number
  flashCrashMinNoBidForReal: number
  flashCrashMinNoBidRiseForReal: number
  flashCrashSkipRealCities: string[]
}

function boolEnv(name: string, fallback: boolean) {
  const value = process.env[name]?.trim().toLowerCase()
  if (value == null || value === '') return fallback
  return value === '1' || value === 'true' || value === 'yes' || value === 'on'
}

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isFinite(value) ? value : fallback
}

function listEnv(name: string) {
  return (process.env[name] ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
}

function orderTypeEnv() {
  return process.env.WEATHER_SHADOW_ORDER_TYPE?.trim().toUpperCase() === 'FOK' ? 'FOK' : 'FAK'
}

function executionConfig(): ExecutionConfig {
  return {
    executeEarly: boolEnv('WEATHER_SHADOW_EXECUTE_EARLY', true),
    executeFormal: boolEnv('WEATHER_SHADOW_EXECUTE_FORMAL', true),
    executeFlashCrash: boolEnv('WEATHER_SHADOW_EXECUTE_FLASH_CRASH', true),
    notionalUsd: numberEnv('WEATHER_SHADOW_ORDER_USD', 1),
    maxSpendUsd: numberEnv('WEATHER_SHADOW_MAX_SPEND_USD', 1.05),
    orderType: orderTypeEnv(),
    earlyMaxPrice: numberEnv('WEATHER_SHADOW_MAX_EARLY_PRICE', 0.8),
    formalMaxPrice: numberEnv('WEATHER_SHADOW_MAX_FORMAL_PRICE', 0.85),
    flashCrashMaxPrice: numberEnv('WEATHER_SHADOW_MAX_FLASH_CRASH_PRICE', 0.9),
    flashCrashMinNoBidForReal: numberEnv('WEATHER_SHADOW_FLASH_CRASH_MIN_NO_BID_FOR_REAL', 0.5),
    flashCrashMinNoBidRiseForReal: numberEnv('WEATHER_SHADOW_FLASH_CRASH_MIN_NO_BID_RISE_FOR_REAL', 0.05),
    flashCrashSkipRealCities: listEnv('WEATHER_SHADOW_FLASH_CRASH_SKIP_REAL_CITIES'),
  }
}

function signalType(signal: WeatherShadowSignalInput): 'early' | 'formal' | 'flash_crash' | 'unknown' {
  const raw = signal.reasons.find((reason) => reason.startsWith('signal_type='))?.split('=')[1]
  if (raw === 'early' || raw === 'formal' || raw === 'flash_crash') return raw
  return 'unknown'
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.stack || error.message
  return String(error)
}

function reasonValue(signal: WeatherShadowSignalInput, key: string) {
  return signal.reasons.find((reason) => reason.startsWith(`${key}=`))?.split('=')[1]
}

function numberReasonValue(signal: WeatherShadowSignalInput, key: string) {
  const value = Number(reasonValue(signal, key))
  return Number.isFinite(value) ? value : null
}

function reasonWithPrefix(signal: WeatherShadowSignalInput, prefix: string) {
  return signal.reasons.find((reason) => reason.startsWith(prefix))
}

function reasonPartNumber(reason: string | undefined, key: string) {
  const value = Number(reason?.split(/\s+/).find((part) => part.startsWith(`${key}=`))?.split('=')[1])
  return Number.isFinite(value) ? value : null
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function flashCrashNoBidRise(signal: WeatherShadowSignalInput) {
  return reasonPartNumber(reasonWithPrefix(signal, 'flash_no_bid_rise_'), 'rise')
}

function flashCrashAskDropReason(signal: WeatherShadowSignalInput) {
  return reasonWithPrefix(signal, 'flash_yes_ask_drop_')
}

function snapshotObject(signal: WeatherShadowSignalInput) {
  return signal.snapshot && typeof signal.snapshot === 'object' ? signal.snapshot as Record<string, unknown> : {}
}

function snapshotYesAskSamples(signal: WeatherShadowSignalInput) {
  const samples = snapshotObject(signal).yesSamples
  if (!Array.isArray(samples)) return []
  return samples
    .map((sample) => {
      if (!sample || typeof sample !== 'object') return null
      const row = sample as Record<string, unknown>
      const t = typeof row.t === 'number' ? row.t : null
      const ask = typeof row.ask === 'number' ? row.ask : null
      if (t == null || ask == null) return null
      return { t, ask }
    })
    .filter((sample): sample is { t: number; ask: number } => Boolean(sample))
}

async function confirmFlashCrashDualDropAskStability(signal: WeatherShadowSignalInput) {
  if (reasonValue(signal, 'flash_strategy') !== 'dual_drop') return true

  await sleep(500)

  const askReason = flashCrashAskDropReason(signal)
  const from = reasonPartNumber(askReason, 'from')
  const fall = reasonPartNumber(askReason, 'fall')
  if (from == null || fall == null || fall <= 0) {
    signal.reasons.push('flash_ask_stability missing=true')
    return false
  }

  const now = Date.now()
  const samples = snapshotYesAskSamples(signal).filter((sample) => sample.t >= now - 1500)
  if (samples.length < 2) {
    signal.reasons.push(`flash_ask_stability samples=${samples.length}`)
    return false
  }

  const lowLine = from - fall * 0.7
  const reboundCap = from - fall * 0.4
  const lowCount = samples.filter((sample) => sample.ask <= lowLine).length
  const lowRatio = lowCount / samples.length
  const maxAsk = Math.max(...samples.map((sample) => sample.ask))
  const ok = lowRatio >= 0.6 && maxAsk <= reboundCap
  signal.reasons.push(
    `flash_ask_stability low_ratio=${lowRatio.toFixed(2)} max=${maxAsk.toFixed(2)} low_line=${lowLine.toFixed(2)} rebound_cap=${reboundCap.toFixed(2)} samples=${samples.length}`,
  )
  return ok
}

function isFlashCrashSimulationMinute(signal: WeatherShadowSignalInput) {
  const date = signal.triggeredAt ? new Date(signal.triggeredAt) : new Date()
  if (Number.isNaN(date.getTime())) return false
  const minute = date.getMinutes()
  return minute >= 44 && minute <= 45
}

function startFlashTradeCaptureForSubmittedOrder(signalId: number, signal: WeatherShadowSignalInput, startedAt: string) {
  try {
    const sessionId = weatherShadowRepository.createFlashTradeCaptureSession({
      signalId,
      cityName: signal.cityName,
      eventSlug: signal.eventSlug,
      eventTitle: signal.eventTitle,
      lineLabel: signal.oldLineLabel,
      tempC: signal.oldTempC,
      yesAssetId: signal.oldYesAssetId,
      noAssetId: signal.oldNoAssetId,
      startedAt,
    })
    console.log('[WEATHER-SHADOW] flash trade capture auto-started', {
      signalId,
      sessionId,
      city: signal.cityName,
      line: signal.oldLineLabel,
    })
  } catch (error) {
    console.error('[WEATHER-SHADOW] flash trade capture auto-start failed', {
      signalId,
      city: signal.cityName,
      line: signal.oldLineLabel,
      error,
    })
  }
}

type PendingOrder = {
  id: number
  input: OrderRequest
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

class PolymarketOrderDaemon {
  private child: ChildProcessWithoutNullStreams | null = null
  private stdoutBuffer = ''
  private nextId = 1
  private inFlight: PendingOrder | null = null
  private queue: PendingOrder[] = []
  private lastStderr = ''

  placeOrder(input: OrderRequest) {
    return new Promise<unknown>((resolve, reject) => {
      this.queue.push({ id: this.nextId++, input, resolve, reject })
      this.processQueue()
    })
  }

  private ensureChild() {
    if (this.child && !this.child.killed) return this.child
    this.stdoutBuffer = ''
    this.lastStderr = ''
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts/polymarket-order-daemon.mjs')], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    this.child = child
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      this.handleStdout(chunk)
    })
    child.stderr.on('data', (chunk) => {
      this.lastStderr = `${this.lastStderr}${chunk}`.slice(-4000)
    })
    child.on('error', (error) => {
      this.handleChildFailure(error)
    })
    child.on('close', (code) => {
      this.handleChildFailure(new Error(this.lastStderr.trim() || `polymarket-order-daemon exited with code ${code}`))
    })

    return child
  }

  private handleStdout(chunk: string) {
    this.stdoutBuffer += chunk
    let newlineIndex = this.stdoutBuffer.indexOf('\n')
    while (newlineIndex >= 0) {
      const line = this.stdoutBuffer.slice(0, newlineIndex).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1)
      if (line) this.handleMessage(line)
      newlineIndex = this.stdoutBuffer.indexOf('\n')
    }
  }

  private handleMessage(line: string) {
    let message: { id?: number | null; ok?: boolean; response?: unknown; error?: { message?: string; stack?: string | null } }
    try {
      message = JSON.parse(line)
    } catch (error) {
      if (this.inFlight) {
        this.inFlight.reject(new Error(`Invalid polymarket-order-daemon response: ${errorMessage(error)}; stdout=${line}`))
        this.inFlight = null
      }
      this.processQueue()
      return
    }

    const pending = this.inFlight
    if (!pending || message.id !== pending.id) return
    this.inFlight = null
    if (message.ok) {
      pending.resolve(message.response ?? null)
    } else {
      pending.reject(new Error(message.error?.stack || message.error?.message || 'polymarket-order-daemon failed'))
    }
    this.processQueue()
  }

  private handleChildFailure(error: Error) {
    this.child = null
    this.stdoutBuffer = ''
    const pending = this.inFlight
    this.inFlight = null
    if (pending) pending.reject(error)
    if (this.queue.length) queueMicrotask(() => this.processQueue())
  }

  private processQueue() {
    if (this.inFlight || !this.queue.length) return
    const child = this.ensureChild()
    const pending = this.queue.shift()
    if (!pending) return
    this.inFlight = pending
    const payload = JSON.stringify({ id: pending.id, input: pending.input })
    child.stdin.write(`${payload}\n`, (error) => {
      if (!error) return
      if (this.inFlight?.id === pending.id) this.inFlight = null
      pending.reject(error)
      this.processQueue()
    })
  }
}

const polymarketOrderDaemon = new PolymarketOrderDaemon()

function placePolymarketOrder(input: OrderRequest) {
  return polymarketOrderDaemon.placeOrder(input)
}

type ExecutionTask = {
  signalId: number
  signal: WeatherShadowSignalInput
}

class WeatherShadowExecutionQueue {
  private queue: ExecutionTask[] = []
  private running = false

  enqueue(signalId: number, signal: WeatherShadowSignalInput) {
    this.queue.push({ signalId, signal })
    if (!this.running) setImmediate(() => void this.drain())
  }

  private async drain() {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length) {
        const task = this.queue.shift()
        if (!task) continue
        await executeWeatherShadowSignalNow(task.signalId, task.signal)
      }
    } finally {
      this.running = false
      if (this.queue.length) setImmediate(() => void this.drain())
    }
  }
}

const executionQueue = new WeatherShadowExecutionQueue()

type FlashCrashExecutionTask = {
  signal: WeatherShadowSignalInput
  onSignalCreated?: (signalId: number) => void
}

class WeatherShadowFlashCrashExecutionQueue {
  private queue: FlashCrashExecutionTask[] = []
  private running = false

  enqueue(signal: WeatherShadowSignalInput, onSignalCreated?: (signalId: number) => void) {
    this.queue.push({ signal, onSignalCreated })
    if (!this.running) setImmediate(() => void this.drain())
  }

  private async drain() {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length) {
        const task = this.queue.shift()
        if (!task) continue
        await executeWeatherShadowFlashCrashSignalNow(task.signal, task.onSignalCreated)
      }
    } finally {
      this.running = false
      if (this.queue.length) setImmediate(() => void this.drain())
    }
  }
}

const flashCrashExecutionQueue = new WeatherShadowFlashCrashExecutionQueue()

function baseOrderRecord(signalId: number, signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  const type = signalType(signal)
  const priceCap = type === 'early' ? config.earlyMaxPrice : type === 'flash_crash' ? config.flashCrashMaxPrice : config.formalMaxPrice
  return {
    signalId,
    signalKey: signal.signalKey,
    signalType: type,
    cityName: signal.cityName,
    eventSlug: signal.eventSlug,
    oldLineLabel: signal.oldLineLabel,
    newLineLabel: signal.newLineLabel,
    tokenId: signal.oldNoAssetId,
    side: 'BUY' as const,
    outcome: 'NO' as const,
    orderType: config.orderType,
    notionalUsd: config.notionalUsd,
    maxSpendUsd: config.maxSpendUsd,
    priceCap,
    observedAsk: signal.simulatedEntryPrice,
  }
}

export function executeWeatherShadowSignal(signalId: number, signal: WeatherShadowSignalInput) {
  executionQueue.enqueue(signalId, signal)
}

export function executeWeatherShadowFlashCrashSignalFast(signal: WeatherShadowSignalInput, onSignalCreated?: (signalId: number) => void) {
  flashCrashExecutionQueue.enqueue(signal, onSignalCreated)
}

async function executeWeatherShadowSignalNow(signalId: number, signal: WeatherShadowSignalInput) {
  const config = executionConfig()
  const record = baseOrderRecord(signalId, signal, config)

  const skip = (reason: string) => {
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'skipped',
      reason,
      response: null,
      error: null,
    })
    console.log('[WEATHER-SHADOW] execution skipped', { signalId, city: signal.cityName, reason })
  }

  if (record.signalType === 'early' && !config.executeEarly) {
    skip('early_execution_disabled')
    return
  }
  if (record.signalType === 'formal' && !config.executeFormal) {
    skip('formal_execution_disabled')
    return
  }
  if (record.signalType === 'flash_crash' && !config.executeFlashCrash) {
    skip('flash_crash_execution_disabled')
    return
  }
  if (record.signalType === 'flash_crash' && reasonValue(signal, 'flash_window') === '20s') {
    skip('flash_crash_20s_simulation_only')
    return
  }
  if (record.signalType === 'flash_crash' && isFlashCrashSimulationMinute(signal)) {
    skip('flash_crash_window_simulation_only')
    return
  }
  if (
    record.signalType === 'flash_crash' &&
    (signal.oldNoNow == null || signal.oldNoNow < config.flashCrashMinNoBidForReal)
  ) {
    skip('flash_crash_no_bid_too_low')
    return
  }
  if (record.signalType === 'flash_crash') {
    const noBidRise = flashCrashNoBidRise(signal)
    if (noBidRise == null || noBidRise <= config.flashCrashMinNoBidRiseForReal) {
      skip('flash_crash_no_bid_rise_too_low')
      return
    }
  }
  if (record.signalType === 'flash_crash' && !(await confirmFlashCrashDualDropAskStability(signal))) {
    skip('flash_crash_ask_rebound_too_fast')
    return
  }
  if (record.signalType === 'flash_crash' && config.flashCrashSkipRealCities.includes(signal.cityName.toLowerCase())) {
    skip('flash_crash_city_disabled')
    return
  }
  if (!Number.isFinite(config.notionalUsd) || config.notionalUsd <= 0) {
    skip('invalid_notional')
    return
  }
  if (!Number.isFinite(config.maxSpendUsd) || config.maxSpendUsd < config.notionalUsd) {
    skip('invalid_max_spend')
    return
  }
  if (record.observedAsk == null) {
    skip('missing_old_no_ask')
    return
  }
  if (record.observedAsk > (record.priceCap ?? 0)) {
    skip('price_above_cap')
    return
  }

  const attemptedAt = new Date().toISOString()
  const orderPromise = placePolymarketOrder({
    tokenId: signal.oldNoAssetId,
    amount: config.notionalUsd,
    maxSpend: config.maxSpendUsd,
    orderType: config.orderType,
  })

  try {
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'pending',
      reason: 'placing_market_order',
      response: null,
      error: null,
      attemptedAt,
    })
  } catch (error) {
    console.error('[WEATHER-SHADOW] pending order write failed after order dispatch', {
      signalId,
      city: signal.cityName,
      error,
    })
  }

  try {
    const response = await orderPromise

    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'submitted',
      reason: 'place_market_order_ok',
      response,
      error: null,
      attemptedAt,
    })
    console.log('[WEATHER-SHADOW] execution submitted', {
      signalId,
      city: signal.cityName,
      tokenId: signal.oldNoAssetId,
      notionalUsd: config.notionalUsd,
      maxSpendUsd: config.maxSpendUsd,
      response,
    })
  } catch (error) {
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'failed',
      reason: 'place_market_order_failed',
      response: null,
      error: errorMessage(error),
      attemptedAt,
    })
    console.error('[WEATHER-SHADOW] execution failed', {
      signalId,
      city: signal.cityName,
      tokenId: signal.oldNoAssetId,
      error,
    })
  }
}

async function executeWeatherShadowFlashCrashSignalNow(signal: WeatherShadowSignalInput, onSignalCreated?: (signalId: number) => void) {
  const config = executionConfig()
  let savedSignalRecord: { signalId: number; created: boolean } | null = null
  const priceCap = config.flashCrashMaxPrice
  const observedAsk = signal.simulatedEntryPrice

  const ensureSignalRecord = () => {
    if (savedSignalRecord) return savedSignalRecord
    const existingSignalId = weatherShadowRepository.getSignalIdByKey(signal.signalKey)
    if (existingSignalId) {
      savedSignalRecord = { signalId: existingSignalId, created: false }
      return savedSignalRecord
    }
    const createdSignalId = weatherShadowRepository.createSignal(signal)
    if (!createdSignalId) throw new Error(`Unable to create flash crash signal before order write: ${signal.signalKey}`)
    savedSignalRecord = { signalId: createdSignalId, created: true }
    onSignalCreated?.(createdSignalId)
    return savedSignalRecord
  }

  const skip = (reason: string) => {
    const { signalId, created } = ensureSignalRecord()
    if (!created && weatherShadowRepository.listOrders({ signalId, limit: 1 }).length) {
      console.warn('[WEATHER-SHADOW] flash crash duplicate skipped without overwriting existing order', {
        signalId,
        city: signal.cityName,
        reason,
      })
      return
    }
    const record = baseOrderRecord(signalId, signal, config)
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'skipped',
      reason,
      response: null,
      error: null,
    })
    console.log('[WEATHER-SHADOW] flash crash execution skipped', { signalId, city: signal.cityName, reason })
  }

  if (!config.executeFlashCrash) {
    skip('flash_crash_execution_disabled')
    return
  }
  if (reasonValue(signal, 'flash_window') === '20s') {
    skip('flash_crash_20s_simulation_only')
    return
  }
  if (isFlashCrashSimulationMinute(signal)) {
    skip('flash_crash_window_simulation_only')
    return
  }
  if (signal.oldNoNow == null || signal.oldNoNow < config.flashCrashMinNoBidForReal) {
    skip('flash_crash_no_bid_too_low')
    return
  }
  const noBidRise = flashCrashNoBidRise(signal)
  if (noBidRise == null || noBidRise <= config.flashCrashMinNoBidRiseForReal) {
    skip('flash_crash_no_bid_rise_too_low')
    return
  }
  if (!(await confirmFlashCrashDualDropAskStability(signal))) {
    skip('flash_crash_ask_rebound_too_fast')
    return
  }
  if (config.flashCrashSkipRealCities.includes(signal.cityName.toLowerCase())) {
    skip('flash_crash_city_disabled')
    return
  }
  if (!Number.isFinite(config.notionalUsd) || config.notionalUsd <= 0) {
    skip('invalid_notional')
    return
  }
  if (!Number.isFinite(config.maxSpendUsd) || config.maxSpendUsd < config.notionalUsd) {
    skip('invalid_max_spend')
    return
  }
  if (observedAsk == null) {
    skip('missing_old_no_ask')
    return
  }
  if (observedAsk > priceCap) {
    skip('price_above_cap')
    return
  }

  let signalId: number
  let record: ReturnType<typeof baseOrderRecord>
  try {
    const signalRecord = ensureSignalRecord()
    signalId = signalRecord.signalId
    if (!signalRecord.created && weatherShadowRepository.listOrders({ signalId, limit: 1 }).length) {
      console.warn('[WEATHER-SHADOW] flash crash duplicate ignored because order already exists', {
        signalId,
        city: signal.cityName,
        signalKey: signal.signalKey,
      })
      return
    }
    record = baseOrderRecord(signalId, signal, config)
  } catch (error) {
    console.error('[WEATHER-SHADOW] flash crash signal write failed before order dispatch', {
      city: signal.cityName,
      signalKey: signal.signalKey,
      error,
    })
    return
  }

  const attemptedAt = new Date().toISOString()
  const orderPromise = placePolymarketOrder({
    tokenId: signal.oldNoAssetId,
    amount: config.notionalUsd,
    maxSpend: config.maxSpendUsd,
    orderType: config.orderType,
  })

  try {
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'pending',
      reason: 'placing_market_order',
      response: null,
      error: null,
      attemptedAt,
    })
  } catch (error) {
    console.error('[WEATHER-SHADOW] flash crash pending order write failed after order dispatch', {
      signalId,
      city: signal.cityName,
      error,
    })
  }

  try {
    const response = await orderPromise

    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'submitted',
      reason: 'place_market_order_ok',
      response,
      error: null,
      attemptedAt,
    })
    startFlashTradeCaptureForSubmittedOrder(signalId, signal, new Date().toISOString())
    console.log('[WEATHER-SHADOW] flash crash execution submitted', {
      signalId,
      city: signal.cityName,
      tokenId: signal.oldNoAssetId,
      notionalUsd: config.notionalUsd,
      maxSpendUsd: config.maxSpendUsd,
      response,
    })
  } catch (error) {
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'failed',
      reason: 'place_market_order_failed',
      response: null,
      error: errorMessage(error),
      attemptedAt,
    })
    console.error('[WEATHER-SHADOW] flash crash execution failed', {
      signalId,
      city: signal.cityName,
      tokenId: signal.oldNoAssetId,
      error,
    })
  }
}
