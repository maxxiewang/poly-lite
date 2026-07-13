import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import path from 'node:path'
import { weatherShadowRepository } from '@/database/repositories/weather-shadow-repository'
import { centsPrice, flashCrashNoMid } from './flash-crash-order-helpers'
import type { WeatherShadowSignalInput } from './types'

const FLASH_TRADE_CONFIRM_POST_MS = Number(process.env.FLASH_TRADE_CONFIRM_POST_MS ?? 20_000)

type OrderRequest = {
  mode?: 'market'
  tokenId: string
  amount: number
  maxSpend: number
  orderType: 'FAK' | 'FOK'
}

type LimitOrderRequest = {
  mode: 'limit'
  tokenId: string
  side: 'BUY' | 'SELL'
  price: number
  size: number
  expiration: number
}

type CancelOrderRequest = {
  action: 'cancel'
  orderId: string
}

type FetchOrderRequest = {
  action: 'fetch'
  orderId: string
}

type ExecutionConfig = {
  realOrderEnabled: boolean
  executeEarly: boolean
  executeFormal: boolean
  executeFlashCrash: boolean
  flashCrashExecuteStrategies: Set<string> | null
  notionalUsd: number
  maxSpendUsd: number
  orderType: 'FAK' | 'FOK'
  earlyMaxPrice: number
  formalMaxPrice: number
  flashCrashMaxPrice: number
  flashCrashMinNoBidForReal: number
  flashCrashMinNoBidRiseForReal: number
  flashCrashFast30RealEnabled: boolean
  flashCrashFastReverseYes30RealEnabled: boolean
  flashCrashFastReverseYes40RealEnabled: boolean
  flashCrashReverseYesPriceBuffer: number
  flashCrashReverseYesMaxBid: number
  flashCrashReverseYesMaxPrice: number
  flashCrashReverseYesExitMultiplier: number
  flashCrashReverseYesExitMaxPrice: number
  flashCrashNoBidAskRiseMaxNoSpread: number
  flashCrashRestingMinShares: number
  flashCrashRestingCancelAfterMs: number
  flashCrashRestingExpirationBufferMs: number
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

function orderTypeEnv() {
  return process.env.WEATHER_SHADOW_ORDER_TYPE?.trim().toUpperCase() === 'FOK' ? 'FOK' : 'FAK'
}

function strategySetEnv(name: string) {
  const raw = process.env[name]?.trim()
  if (!raw) return null
  const values = raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  return values.length ? new Set(values) : null
}

function executionConfig(): ExecutionConfig {
  return {
    realOrderEnabled: boolEnv('WEATHER_SHADOW_REAL_ORDER_ENABLED', true),
    executeEarly: boolEnv('WEATHER_SHADOW_EXECUTE_EARLY', true),
    executeFormal: boolEnv('WEATHER_SHADOW_EXECUTE_FORMAL', true),
    executeFlashCrash: boolEnv('WEATHER_SHADOW_EXECUTE_FLASH_CRASH', true),
    flashCrashExecuteStrategies: strategySetEnv('WEATHER_SHADOW_FLASH_CRASH_EXECUTE_STRATEGIES'),
    notionalUsd: numberEnv('WEATHER_SHADOW_ORDER_USD', 1),
    maxSpendUsd: numberEnv('WEATHER_SHADOW_MAX_SPEND_USD', 1.05),
    orderType: orderTypeEnv(),
    earlyMaxPrice: numberEnv('WEATHER_SHADOW_MAX_EARLY_PRICE', 0.8),
    formalMaxPrice: numberEnv('WEATHER_SHADOW_MAX_FORMAL_PRICE', 0.85),
    flashCrashMaxPrice: numberEnv('WEATHER_SHADOW_MAX_FLASH_CRASH_PRICE', 0.96),
    flashCrashMinNoBidForReal: numberEnv('WEATHER_SHADOW_FLASH_CRASH_MIN_NO_BID_FOR_REAL', 0.5),
    flashCrashMinNoBidRiseForReal: numberEnv('WEATHER_SHADOW_FLASH_CRASH_MIN_NO_BID_RISE_FOR_REAL', 0.05),
    flashCrashFast30RealEnabled: boolEnv('WEATHER_SHADOW_FLASH_CRASH_FAST30_REAL_ENABLED', false),
    flashCrashFastReverseYes30RealEnabled: boolEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_REVERSE_YES30_REAL_ENABLED', false),
    flashCrashFastReverseYes40RealEnabled: boolEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_REVERSE_YES40_REAL_ENABLED', false),
    flashCrashReverseYesPriceBuffer: numberEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_REVERSE_YES_PRICE_BUFFER', 0.05),
    flashCrashReverseYesMaxBid: numberEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_REVERSE_YES_MAX_BID', 0.25),
    flashCrashReverseYesMaxPrice: numberEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_REVERSE_YES_MAX_PRICE', 0.3),
    flashCrashReverseYesExitMultiplier: numberEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_REVERSE_YES_EXIT_MULTIPLIER', 1.8),
    flashCrashReverseYesExitMaxPrice: numberEnv('WEATHER_SHADOW_FLASH_CRASH_FAST_REVERSE_YES_EXIT_MAX_PRICE', 0.9),
    flashCrashNoBidAskRiseMaxNoSpread: numberEnv('WEATHER_SHADOW_FLASH_CRASH_NO_BID_ASK_RISE_MAX_NO_SPREAD', 0.18),
    flashCrashRestingMinShares: numberEnv('WEATHER_SHADOW_FLASH_CRASH_RESTING_MIN_SHARES', 5),
    flashCrashRestingCancelAfterMs: numberEnv('WEATHER_SHADOW_FLASH_CRASH_RESTING_CANCEL_AFTER_MS', 60_000),
    flashCrashRestingExpirationBufferMs: numberEnv('WEATHER_SHADOW_FLASH_CRASH_RESTING_EXPIRATION_BUFFER_MS', 300_000),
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

function isBidAskAmountDropSignal(signal: WeatherShadowSignalInput) {
  return reasonValue(signal, 'flash_strategy') === 'bid_ask_amount_drop'
}

function isNoBidAskRiseSignal(signal: WeatherShadowSignalInput) {
  return reasonValue(signal, 'flash_strategy') === 'no_bid_ask_rise'
}

function isFastNoMidRiseSignal(signal: WeatherShadowSignalInput) {
  const strategy = reasonValue(signal, 'flash_strategy')
  return strategy === 'no_mid_fast_rise' || strategy === 'no_mid_fast_rise_30'
}

function isFastReverseYesSignal(signal: WeatherShadowSignalInput) {
  const strategy = reasonValue(signal, 'flash_strategy')
  return strategy === 'no_mid_fast_reverse_yes_40' || strategy === 'no_mid_fast_reverse_yes_30'
}

function isFastMidStrategy(signal: WeatherShadowSignalInput) {
  return isFastNoMidRiseSignal(signal) || isFastReverseYesSignal(signal)
}

function isFastReverseYes30Signal(signal: WeatherShadowSignalInput) {
  return reasonValue(signal, 'flash_strategy') === 'no_mid_fast_reverse_yes_30'
}

function isFastReverseYesRealOrderEnabled(signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  return isFastReverseYes30Signal(signal) ? config.flashCrashFastReverseYes30RealEnabled : config.flashCrashFastReverseYes40RealEnabled
}

function reverseYesBestBid(signal: WeatherShadowSignalInput) {
  const raw = reasonValue(signal, 'flash_yes_bid')
  if (raw == null || raw === 'na') return null
  const price = Number(raw)
  return Number.isFinite(price) ? price : null
}

function flashCrashReverseYesLimitPrice(signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  const bid = reverseYesBestBid(signal)
  if (bid == null || bid > config.flashCrashReverseYesMaxBid) return null
  return centsPrice(Math.min(bid + config.flashCrashReverseYesPriceBuffer, config.flashCrashReverseYesMaxPrice))
}

function reverseYesEntrySkipReason(signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  const bid = reverseYesBestBid(signal)
  if (bid == null) return 'reverse_yes_bid_missing'
  if (bid > config.flashCrashReverseYesMaxBid) return 'reverse_yes_bid_above_cap'
  return null
}

function isFast30NoMidRiseSignal(signal: WeatherShadowSignalInput) {
  return reasonValue(signal, 'flash_strategy') === 'no_mid_fast_rise_30'
}

function flashCrashStrategy(signal: WeatherShadowSignalInput) {
  return reasonValue(signal, 'flash_strategy') ?? 'unknown'
}

function isFlashCrashStrategyExecutionAllowed(signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  return !config.flashCrashExecuteStrategies || config.flashCrashExecuteStrategies.has(flashCrashStrategy(signal))
}

function isFlashCrashRestingLimitSignal(signal: WeatherShadowSignalInput) {
  const window = reasonValue(signal, 'flash_window')
  if (isFastMidStrategy(signal)) return window === '3s'
  return false
}

function isFlashCrashSimulationOnlyWindow(signal: WeatherShadowSignalInput) {
  return isNoBidAskRiseSignal(signal) || isBidAskAmountDropSignal(signal)
}

function flashCrashNoSpread(signal: WeatherShadowSignalInput) {
  const fromReason = reasonPartNumber(reasonWithPrefix(signal, 'flash_no_spread='), 'flash_no_spread')
  if (fromReason != null) return fromReason
  if (signal.oldNoNow == null || signal.simulatedEntryPrice == null) return null
  return signal.simulatedEntryPrice - signal.oldNoNow
}

function reasonWithPrefix(signal: WeatherShadowSignalInput, prefix: string) {
  return signal.reasons.find((reason) => reason.startsWith(prefix))
}

function reasonPartNumber(reason: string | undefined, key: string) {
  const value = Number(reason?.split(/\s+/).find((part) => part.startsWith(`${key}=`))?.split('=')[1])
  return Number.isFinite(value) ? value : null
}

function flashCrashNoBidRise(signal: WeatherShadowSignalInput) {
  return reasonPartNumber(
    reasonWithPrefix(signal, 'flash_no_bid_rise_3s ') ??
      reasonWithPrefix(signal, 'flash_no_bid_rise_5s ') ??
      reasonWithPrefix(signal, 'flash_no_bid_rise_10s ') ??
      reasonWithPrefix(signal, 'flash_no_bid_rise_15s ') ??
      reasonWithPrefix(signal, 'flash_no_bid_rise_20s '),
    'rise',
  )
}

function extractOrderId(response: unknown): string | null {
  if (!response || typeof response !== 'object') return null
  const record = response as Record<string, unknown>
  const direct = record.orderId ?? record.orderID ?? record.order_id ?? record.id
  if (typeof direct === 'string' && direct) return direct
  const nested = record.order
  if (nested && typeof nested === 'object') {
    const nestedRecord = nested as Record<string, unknown>
    const nestedId = nestedRecord.orderId ?? nestedRecord.orderID ?? nestedRecord.order_id ?? nestedRecord.id
    if (typeof nestedId === 'string' && nestedId) return nestedId
  }
  return null
}

function parseJsonObject(value: string | null | undefined) {
  if (!value) return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

function parseJsonArray(value: string | null | undefined) {
  if (!value) return [] as unknown[]
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function tradeTimestampMs(trade: unknown) {
  if (!trade || typeof trade !== 'object') return null
  const value = (trade as Record<string, unknown>).tradeTimestamp
  if (typeof value !== 'string') return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

type ExchangeOrderState = {
  status: string | null
  matchedShares: number | null
  price: number | null
}

function exchangeNumber(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = Number(record[key])
    if (Number.isFinite(value)) return value
  }
  return null
}

function parseMatchedShares(value: number | null, requestedShares: number) {
  if (value == null || value < 0) return null
  // The client normally returns decimal shares. Some older CLOB responses use 6-decimal fixed units.
  if (value <= requestedShares + 0.000_001) return value
  const fixedPoint = value / 1_000_000
  if (fixedPoint <= requestedShares + 0.000_001) return fixedPoint
  return null
}

function parseExchangeOrderState(response: unknown, requestedShares: number): ExchangeOrderState {
  if (!response || typeof response !== 'object') return { status: null, matchedShares: null, price: null }
  const record = response as Record<string, unknown>
  const rawMatched = exchangeNumber(record, 'sizeMatched', 'size_matched')
  const status = typeof (record.status ?? record.orderStatus) === 'string' ? String(record.status ?? record.orderStatus) : null
  const matchedShares = parseMatchedShares(rawMatched, requestedShares)
  return {
    status,
    matchedShares: matchedShares ?? (status?.toLowerCase().includes('matched') ? requestedShares : null),
    price: exchangeNumber(record, 'price'),
  }
}

function reverseYesExitPrice(entryAveragePrice: number, config: ExecutionConfig) {
  if (!Number.isFinite(entryAveragePrice) || entryAveragePrice <= 0) return null
  const target = Math.min(entryAveragePrice * config.flashCrashReverseYesExitMultiplier, config.flashCrashReverseYesExitMaxPrice)
  return centsPrice(target)
}

function isFlashTradeConfirmed(signalId: number) {
  const confirmation = weatherShadowRepository.getFlashTradeConfirmation(signalId)
  const preWindow = parseJsonObject(confirmation?.pre_window_json)
  const fromMs = typeof preWindow?.from === 'string' ? new Date(preWindow.from).getTime() : NaN
  const toMs = typeof preWindow?.to === 'string' ? new Date(preWindow.to).getTime() : NaN
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return false
  const confirmationDeadlineMs = toMs + FLASH_TRADE_CONFIRM_POST_MS
  return parseJsonArray(confirmation?.matched_trades_json).some((trade) => {
    const ms = tradeTimestampMs(trade)
    return ms != null && ms >= fromMs && ms <= confirmationDeadlineMs
  })
}

async function waitForFlashTradeConfirmed(signalId: number, timeoutMs = FLASH_TRADE_CONFIRM_POST_MS) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() <= deadline) {
    if (isFlashTradeConfirmed(signalId)) return true
    await sleep(250)
  }
  return isFlashTradeConfirmed(signalId)
}

function isFlashCrashCityWindowBlocked(signal: WeatherShadowSignalInput) {
  const cityWindow = reasonValue(signal, 'city_signal_window')
  return cityWindow === 'simulate' || cityWindow === 'off'
}

type PendingOrder = {
  id: number
  input: OrderRequest | LimitOrderRequest | CancelOrderRequest | FetchOrderRequest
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

  placeOrder(input: OrderRequest | LimitOrderRequest | CancelOrderRequest | FetchOrderRequest) {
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

// Status reads use a separate child process so short-interval lifecycle polling
// cannot sit in front of a new order or cancellation in the execution queue.
const polymarketOrderDaemon = new PolymarketOrderDaemon()
const polymarketOrderStatusDaemon = new PolymarketOrderDaemon()

function placePolymarketOrder(input: OrderRequest) {
  return polymarketOrderDaemon.placeOrder(input)
}

export function placePolymarketFakOrder(input: { tokenId: string; amount: number; maxSpend: number }) {
  return placePolymarketOrder({ ...input, orderType: 'FAK' })
}

function placePolymarketLimitOrder(input: LimitOrderRequest) {
  return polymarketOrderDaemon.placeOrder(input)
}

function cancelPolymarketOrder(input: CancelOrderRequest) {
  return polymarketOrderDaemon.placeOrder(input)
}

function fetchPolymarketOrder(input: FetchOrderRequest) {
  return polymarketOrderStatusDaemon.placeOrder(input)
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
    tokenId: isFastReverseYesSignal(signal) ? signal.oldYesAssetId : signal.oldNoAssetId,
    side: 'BUY' as const,
    outcome: isFastReverseYesSignal(signal) ? ('YES' as const) : ('NO' as const),
    orderType: config.orderType as string,
    notionalUsd: config.notionalUsd,
    maxSpendUsd: config.maxSpendUsd,
    priceCap,
    observedAsk: isFastReverseYesSignal(signal) ? reverseYesBestBid(signal) : signal.simulatedEntryPrice,
  }
}

function flashCrashRestingLimitOrderRecord(signalId: number, signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  const limitPrice = isFastReverseYesSignal(signal) ? flashCrashReverseYesLimitPrice(signal, config) : flashCrashNoMid(signal)
  const notionalUsd = limitPrice == null ? 0 : config.flashCrashRestingMinShares * limitPrice
  return {
    ...baseOrderRecord(signalId, signal, config),
    orderType: 'GTD',
    notionalUsd,
    maxSpendUsd: notionalUsd,
    observedAsk: limitPrice ?? signal.simulatedEntryPrice,
  }
}

function orderRecordForSignal(signalId: number, signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  if (signalType(signal) === 'flash_crash' && isFlashCrashRestingLimitSignal(signal)) {
    return flashCrashRestingLimitOrderRecord(signalId, signal, config)
  }
  return baseOrderRecord(signalId, signal, config)
}

function scheduleRestingOrderCancel(
  orderId: string | null,
  record: ReturnType<typeof baseOrderRecord>,
  submittedResponse: unknown,
  config: ExecutionConfig,
) {
  if (!orderId) return
  setTimeout(() => {
    cancelPolymarketOrder({ action: 'cancel', orderId })
      .then((cancelResponse) => {
        weatherShadowRepository.upsertOrder({
          ...record,
          status: 'submitted',
          reason: 'limit_order_cancel_requested',
          response: {
            orderId,
            submitted: submittedResponse,
            cancel: cancelResponse,
          },
          error: null,
          attemptedAt: new Date().toISOString(),
        })
        console.log('[WEATHER-SHADOW] resting limit order cancel requested', {
          signalId: record.signalId,
          city: record.cityName,
          orderId,
          cancelResponse,
        })
      })
      .catch((error) => {
        weatherShadowRepository.upsertOrder({
          ...record,
          status: 'submitted',
          reason: 'limit_order_cancel_failed',
          response: {
            orderId,
            submitted: submittedResponse,
          },
          error: errorMessage(error),
          attemptedAt: new Date().toISOString(),
        })
        console.error('[WEATHER-SHADOW] resting limit order cancel failed', {
          signalId: record.signalId,
          city: record.cityName,
          orderId,
          error,
        })
      })
  }, Math.max(1_000, config.flashCrashRestingCancelAfterMs))
}

async function monitorReverseYesExitOrder(input: {
  legId: number
  orderId: string
  requestedShares: number
  cancelAfterMs: number
}) {
  const deadline = Date.now() + Math.max(1_000, input.cancelAfterMs)
  let highestMatched = 0
  let lastPersistedMatched = 0
  let lastPersistedStatus: 'live' | 'filled' = 'live'
  let lastPersistedAveragePrice: number | null = null
  const refresh = async () => {
    try {
      const response = await fetchPolymarketOrder({ action: 'fetch', orderId: input.orderId })
      const state = parseExchangeOrderState(response, input.requestedShares)
      if (state.matchedShares != null) highestMatched = Math.max(highestMatched, state.matchedShares)
      const status = highestMatched >= input.requestedShares - 0.000_001 ? 'filled' : 'live'
      const averageFillPrice = highestMatched > 0 ? state.price : null
      if (
        highestMatched !== lastPersistedMatched ||
        status !== lastPersistedStatus ||
        averageFillPrice !== lastPersistedAveragePrice
      ) {
        weatherShadowRepository.updateReverseYesOrderLeg(input.legId, {
          filledShares: highestMatched,
          averageFillPrice,
          status,
          response,
          error: null,
        })
        lastPersistedMatched = highestMatched
        lastPersistedStatus = status
        lastPersistedAveragePrice = averageFillPrice
      }
    } catch (error) {
      console.warn('[WEATHER-SHADOW] reverse YES exit status poll failed', { legId: input.legId, orderId: input.orderId, error: errorMessage(error) })
    }
  }
  while (Date.now() < deadline && highestMatched < input.requestedShares - 0.000_001) {
    await refresh()
    if (highestMatched >= input.requestedShares - 0.000_001) return
    await sleep(500)
  }
  if (highestMatched >= input.requestedShares - 0.000_001) return
  try {
    const response = await cancelPolymarketOrder({ action: 'cancel', orderId: input.orderId })
    weatherShadowRepository.updateReverseYesOrderLeg(input.legId, {
      cancelRequestedAt: new Date().toISOString(),
      status: 'cancelled',
      response: { cancel: response },
      error: null,
    })
  } catch (error) {
    weatherShadowRepository.updateReverseYesOrderLeg(input.legId, { error: errorMessage(error) })
    console.error('[WEATHER-SHADOW] reverse YES exit cancel failed', { legId: input.legId, orderId: input.orderId, error })
  }
}

async function submitReverseYesExitOrder(input: {
  signalId: number
  parentLegId: number
  tokenId: string
  shares: number
  entryAveragePrice: number
  config: ExecutionConfig
}) {
  const limitPrice = reverseYesExitPrice(input.entryAveragePrice, input.config)
  if (limitPrice == null || input.shares <= 0) return
  const legId = weatherShadowRepository.createReverseYesOrderLeg({
    signalId: input.signalId,
    parentOrderId: input.parentLegId,
    leg: 'exit_sell',
    exchangeOrderId: null,
    tokenId: input.tokenId,
    side: 'SELL',
    limitPrice,
    requestedShares: input.shares,
    status: 'pending',
    response: { entryAveragePrice: input.entryAveragePrice, exitMultiplier: input.config.flashCrashReverseYesExitMultiplier, exitMaxPrice: input.config.flashCrashReverseYesExitMaxPrice },
  })
  const expiration = Math.floor((Date.now() + Math.max(input.config.flashCrashRestingExpirationBufferMs, 65_000)) / 1_000)
  try {
    const response = await placePolymarketLimitOrder({
      mode: 'limit',
      tokenId: input.tokenId,
      side: 'SELL',
      price: limitPrice,
      size: input.shares,
      expiration,
    })
    const orderId = extractOrderId(response)
    weatherShadowRepository.updateReverseYesOrderLeg(legId, {
      exchangeOrderId: orderId,
      status: 'live',
      response: { orderId, price: limitPrice, size: input.shares, expiration, cancelAfterMs: input.config.flashCrashRestingCancelAfterMs, submitted: response },
      error: null,
    })
    if (orderId) {
      void monitorReverseYesExitOrder({
        legId,
        orderId,
        requestedShares: input.shares,
        cancelAfterMs: input.config.flashCrashRestingCancelAfterMs,
      })
    }
    console.log('[WEATHER-SHADOW] reverse YES exit order submitted', { signalId: input.signalId, legId, orderId, tokenId: input.tokenId, price: limitPrice, shares: input.shares })
  } catch (error) {
    weatherShadowRepository.updateReverseYesOrderLeg(legId, { status: 'failed', error: errorMessage(error) })
    console.error('[WEATHER-SHADOW] reverse YES exit order failed', { signalId: input.signalId, legId, tokenId: input.tokenId, price: limitPrice, shares: input.shares, error })
  }
}

async function monitorReverseYesEntryOrder(input: {
  signalId: number
  entryLegId: number
  entryOrderId: string
  tokenId: string
  requestedShares: number
  entryLimitPrice: number
  initialMatchedShares: number
  initialFillPrice: number | null
  config: ExecutionConfig
}) {
  const deadline = Date.now() + Math.max(1_000, input.config.flashCrashRestingCancelAfterMs)
  let highestMatched = input.initialMatchedShares
  let observedPrice: number | null = input.initialFillPrice
  let cancelled = false
  let lastPersistedMatched = input.initialMatchedShares
  let lastPersistedStatus: 'live' | 'filled' = input.initialMatchedShares >= input.requestedShares - 0.000_001 ? 'filled' : 'live'
  let lastPersistedAveragePrice = input.initialMatchedShares > 0 ? input.initialFillPrice ?? input.entryLimitPrice : null

  const refresh = async () => {
    try {
      const response = await fetchPolymarketOrder({ action: 'fetch', orderId: input.entryOrderId })
      const state = parseExchangeOrderState(response, input.requestedShares)
      if (state.matchedShares != null) highestMatched = Math.max(highestMatched, state.matchedShares)
      if (state.price != null) observedPrice = state.price
      const status = highestMatched >= input.requestedShares - 0.000_001 ? 'filled' : 'live'
      const averageFillPrice = highestMatched > 0 ? observedPrice ?? input.entryLimitPrice : null
      if (
        highestMatched !== lastPersistedMatched ||
        status !== lastPersistedStatus ||
        averageFillPrice !== lastPersistedAveragePrice
      ) {
        weatherShadowRepository.updateReverseYesOrderLeg(input.entryLegId, {
          filledShares: highestMatched,
          averageFillPrice,
          status,
          response,
          error: null,
        })
        lastPersistedMatched = highestMatched
        lastPersistedStatus = status
        lastPersistedAveragePrice = averageFillPrice
      }
    } catch (error) {
      console.warn('[WEATHER-SHADOW] reverse YES entry status poll failed', { signalId: input.signalId, orderId: input.entryOrderId, error: errorMessage(error) })
    }
  }

  while (Date.now() < deadline && highestMatched <= 0) {
    await refresh()
    if (highestMatched > 0) break
    await sleep(500)
  }

  try {
    const cancelResponse = await cancelPolymarketOrder({ action: 'cancel', orderId: input.entryOrderId })
    cancelled = true
    weatherShadowRepository.updateReverseYesOrderLeg(input.entryLegId, {
      cancelRequestedAt: new Date().toISOString(),
      response: { cancel: cancelResponse },
      error: null,
    })
  } catch (error) {
    const cancelError = errorMessage(error)
    weatherShadowRepository.updateReverseYesOrderLeg(input.entryLegId, {
      status: highestMatched >= input.requestedShares - 0.000_001 ? 'filled' : 'failed',
      error: cancelError,
    })
    console.error('[WEATHER-SHADOW] reverse YES entry cancel failed', { signalId: input.signalId, orderId: input.entryOrderId, error })
    // A partial entry may continue filling after a failed cancellation. Do not
    // create an exit order with an undersized quantity in that case.
    if (highestMatched < input.requestedShares - 0.000_001) return
  }

  // Give the CLOB a brief chance to settle a match that raced with the cancellation.
  await sleep(cancelled ? 250 : 500)
  await refresh()
  if (highestMatched <= 0) {
    weatherShadowRepository.updateReverseYesOrderLeg(input.entryLegId, { status: cancelled ? 'cancelled' : 'failed' })
    return
  }

  const entryAveragePrice = observedPrice ?? input.entryLimitPrice
  weatherShadowRepository.updateReverseYesOrderLeg(input.entryLegId, {
    filledShares: highestMatched,
    averageFillPrice: entryAveragePrice,
    status: 'filled',
  })
  await submitReverseYesExitOrder({
    signalId: input.signalId,
    parentLegId: input.entryLegId,
    tokenId: input.tokenId,
    shares: highestMatched,
    entryAveragePrice,
    config: input.config,
  })
}

async function submitFlashCrashRestingLimitOrder(signalId: number, signal: WeatherShadowSignalInput, config: ExecutionConfig) {
  const reverseYesSkipReason = isFastReverseYesSignal(signal) ? reverseYesEntrySkipReason(signal, config) : null
  const limitPrice = isFastReverseYesSignal(signal) ? flashCrashReverseYesLimitPrice(signal, config) : flashCrashNoMid(signal)
  if (limitPrice == null || (!isFastMidStrategy(signal) && limitPrice > config.flashCrashMaxPrice)) {
    return reverseYesSkipReason ?? 'resting_limit_price_invalid'
  }
  if (!Number.isFinite(config.flashCrashRestingMinShares) || config.flashCrashRestingMinShares <= 0) return 'resting_limit_size_invalid'

  const record = flashCrashRestingLimitOrderRecord(signalId, signal, config)
  const attemptedAt = new Date().toISOString()
  const expiration = Math.floor((Date.now() + Math.max(config.flashCrashRestingExpirationBufferMs, 65_000)) / 1000)
  const entryLegId = isFastReverseYesSignal(signal)
    ? weatherShadowRepository.createReverseYesOrderLeg({
        signalId,
        leg: 'entry_buy',
        exchangeOrderId: null,
        tokenId: signal.oldYesAssetId,
        side: 'BUY',
        limitPrice,
        requestedShares: config.flashCrashRestingMinShares,
        status: 'pending',
        response: { expiration, cancelAfterMs: config.flashCrashRestingCancelAfterMs },
      })
    : null
  const orderPromise = placePolymarketLimitOrder({
    mode: 'limit',
    tokenId: isFastReverseYesSignal(signal) ? signal.oldYesAssetId : signal.oldNoAssetId,
    side: 'BUY',
    price: limitPrice,
    size: config.flashCrashRestingMinShares,
    expiration,
  })

  try {
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'pending',
      reason: 'placing_limit_order',
      response: {
        price: limitPrice,
        size: config.flashCrashRestingMinShares,
        expiration,
        cancelAfterMs: config.flashCrashRestingCancelAfterMs,
      },
      error: null,
      attemptedAt,
    })
  } catch (error) {
    console.error('[WEATHER-SHADOW] flash crash pending resting order write failed after order dispatch', {
      signalId,
      city: signal.cityName,
      error,
    })
  }

  try {
    const response = await orderPromise
    const orderId = extractOrderId(response)
    const submittedState = parseExchangeOrderState(response, config.flashCrashRestingMinShares)
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'submitted',
      reason: 'place_limit_order_ok',
      response: {
        orderId,
        price: limitPrice,
        size: config.flashCrashRestingMinShares,
        expiration,
        cancelAfterMs: config.flashCrashRestingCancelAfterMs,
        submitted: response,
      },
      error: null,
      attemptedAt,
    })
    if (entryLegId != null) {
      weatherShadowRepository.updateReverseYesOrderLeg(entryLegId, {
        exchangeOrderId: orderId,
        filledShares: submittedState.matchedShares ?? 0,
        averageFillPrice: submittedState.matchedShares ? submittedState.price ?? limitPrice : null,
        status: submittedState.matchedShares && submittedState.matchedShares >= config.flashCrashRestingMinShares - 0.000_001 ? 'filled' : 'live',
        response: { orderId, price: limitPrice, size: config.flashCrashRestingMinShares, expiration, cancelAfterMs: config.flashCrashRestingCancelAfterMs, submitted: response },
        error: null,
      })
      if (orderId) {
        void monitorReverseYesEntryOrder({
          signalId,
          entryLegId,
          entryOrderId: orderId,
          tokenId: signal.oldYesAssetId,
          requestedShares: config.flashCrashRestingMinShares,
          entryLimitPrice: limitPrice,
          initialMatchedShares: submittedState.matchedShares ?? 0,
          initialFillPrice: submittedState.price,
          config,
        })
      } else {
        weatherShadowRepository.updateReverseYesOrderLeg(entryLegId, { status: 'failed', error: 'Polymarket response did not include an orderId' })
      }
    } else {
      scheduleRestingOrderCancel(orderId, record, response, config)
    }
    console.log('[WEATHER-SHADOW] flash crash resting limit order submitted', {
      signalId,
      city: signal.cityName,
      tokenId: isFastReverseYesSignal(signal) ? signal.oldYesAssetId : signal.oldNoAssetId,
      orderId,
      price: limitPrice,
      size: config.flashCrashRestingMinShares,
      expiration,
      response,
    })
  } catch (error) {
    weatherShadowRepository.upsertOrder({
      ...record,
      status: 'failed',
      reason: 'place_limit_order_failed',
      response: null,
      error: errorMessage(error),
      attemptedAt,
    })
    console.error('[WEATHER-SHADOW] flash crash resting limit order failed', {
      signalId,
      city: signal.cityName,
      tokenId: isFastReverseYesSignal(signal) ? signal.oldYesAssetId : signal.oldNoAssetId,
      price: limitPrice,
      size: config.flashCrashRestingMinShares,
      error,
    })
    if (entryLegId != null) weatherShadowRepository.updateReverseYesOrderLeg(entryLegId, { status: 'failed', error: errorMessage(error) })
  }
  return null
}

export function executeWeatherShadowSignal(signalId: number, signal: WeatherShadowSignalInput) {
  executionQueue.enqueue(signalId, signal)
}

export function executeWeatherShadowFlashCrashSignalFast(signal: WeatherShadowSignalInput, onSignalCreated?: (signalId: number) => void) {
  flashCrashExecutionQueue.enqueue(signal, onSignalCreated)
}

async function executeWeatherShadowSignalNow(signalId: number, signal: WeatherShadowSignalInput) {
  const config = executionConfig()
  const record = orderRecordForSignal(signalId, signal, config)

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
  if (record.signalType === 'flash_crash' && !isFlashCrashStrategyExecutionAllowed(signal, config)) {
    skip('flash_crash_strategy_execution_disabled')
    return
  }
  if (record.signalType === 'flash_crash' && !isFastMidStrategy(signal) && reasonValue(signal, 'flash_window') === '20s') {
    skip('flash_crash_20s_simulation_only')
    return
  }
  if (record.signalType === 'flash_crash' && !isFastMidStrategy(signal) && isFlashCrashCityWindowBlocked(signal)) {
    skip('flash_crash_window_simulation_only')
    return
  }
  if (
    record.signalType === 'flash_crash' &&
    !isFastMidStrategy(signal) &&
    !isBidAskAmountDropSignal(signal) &&
    (signal.oldNoNow == null || signal.oldNoNow < config.flashCrashMinNoBidForReal)
  ) {
    skip('flash_crash_no_bid_too_low')
    return
  }
  if (record.signalType === 'flash_crash' && !isFastMidStrategy(signal) && !isBidAskAmountDropSignal(signal)) {
    const noBidRise = flashCrashNoBidRise(signal)
    if (noBidRise == null || noBidRise <= config.flashCrashMinNoBidRiseForReal) {
      skip('flash_crash_no_bid_rise_too_low')
      return
    }
  }
  if (
    record.signalType === 'flash_crash' &&
    !isFastReverseYesSignal(signal) &&
    (isFastNoMidRiseSignal(signal) || !isBidAskAmountDropSignal(signal) || isFlashCrashRestingLimitSignal(signal))
  ) {
    if (!(await waitForFlashTradeConfirmed(signalId))) {
      skip('flash_crash_trade_confirmation_missing')
      return
    }
  }
  if (record.signalType === 'flash_crash' && !isFastMidStrategy(signal) && (isNoBidAskRiseSignal(signal) || isBidAskAmountDropSignal(signal))) {
    const noSpread = flashCrashNoSpread(signal)
    if (noSpread == null || noSpread > config.flashCrashNoBidAskRiseMaxNoSpread) {
      skip('flash_crash_no_spread_too_wide')
      return
    }
  }
  if (!Number.isFinite(config.notionalUsd) || config.notionalUsd <= 0) {
    skip('invalid_notional')
    return
  }
  if (!Number.isFinite(config.maxSpendUsd) || config.maxSpendUsd < config.notionalUsd) {
    skip('invalid_max_spend')
    return
  }
  if (record.signalType === 'flash_crash' && isFast30NoMidRiseSignal(signal) && !config.flashCrashFast30RealEnabled) {
    skip('flash_crash_fast30_real_disabled')
    return
  }
  if (record.signalType === 'flash_crash' && isFastReverseYesSignal(signal) && !isFastReverseYesRealOrderEnabled(signal, config)) {
    skip('flash_crash_reverse_yes_real_disabled')
    return
  }
  if (record.signalType === 'flash_crash' && isFlashCrashSimulationOnlyWindow(signal)) {
    skip('flash_crash_window_real_order_disabled')
    return
  }
  if (!isFastMidStrategy(signal)) {
    if (record.observedAsk == null) {
      skip('missing_old_no_ask')
      return
    }
    if (record.observedAsk > (record.priceCap ?? 0)) {
      skip('price_above_cap')
      return
    }
  }
  if (!config.realOrderEnabled) {
    skip('real_order_disabled')
    return
  }
  if (record.signalType === 'flash_crash' && isFlashCrashRestingLimitSignal(signal)) {
    const skipReason = await submitFlashCrashRestingLimitOrder(signalId, signal, config)
    if (skipReason) skip(skipReason)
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
    const record = orderRecordForSignal(signalId, signal, config)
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
  if (!isFlashCrashStrategyExecutionAllowed(signal, config)) {
    skip('flash_crash_strategy_execution_disabled')
    return
  }
  if (!isFastMidStrategy(signal) && reasonValue(signal, 'flash_window') === '20s') {
    skip('flash_crash_20s_simulation_only')
    return
  }
  if (!isFastMidStrategy(signal) && isFlashCrashCityWindowBlocked(signal)) {
    skip('flash_crash_window_simulation_only')
    return
  }
  if (!isFastMidStrategy(signal) && !isBidAskAmountDropSignal(signal) && (signal.oldNoNow == null || signal.oldNoNow < config.flashCrashMinNoBidForReal)) {
    skip('flash_crash_no_bid_too_low')
    return
  }
  if (!isFastMidStrategy(signal) && !isBidAskAmountDropSignal(signal)) {
    const noBidRise = flashCrashNoBidRise(signal)
    if (noBidRise == null || noBidRise <= config.flashCrashMinNoBidRiseForReal) {
      skip('flash_crash_no_bid_rise_too_low')
      return
    }
  }
  if (!isFastMidStrategy(signal) && (isNoBidAskRiseSignal(signal) || isBidAskAmountDropSignal(signal))) {
    const noSpread = flashCrashNoSpread(signal)
    if (noSpread == null || noSpread > config.flashCrashNoBidAskRiseMaxNoSpread) {
      skip('flash_crash_no_spread_too_wide')
      return
    }
  }
  if (!isFastMidStrategy(signal)) {
    if (observedAsk == null) {
      skip('missing_old_no_ask')
      return
    }
    if (observedAsk > priceCap) {
      skip('price_above_cap')
      return
    }
  }
  if (!isFastReverseYesSignal(signal)) {
    const signalRecordForConfirmation = ensureSignalRecord()
    if (!(await waitForFlashTradeConfirmed(signalRecordForConfirmation.signalId))) {
      skip('flash_crash_trade_confirmation_missing')
      return
    }
  }
  if (isFast30NoMidRiseSignal(signal) && !config.flashCrashFast30RealEnabled) {
    skip('flash_crash_fast30_real_disabled')
    return
  }
  if (isFastReverseYesSignal(signal) && !isFastReverseYesRealOrderEnabled(signal, config)) {
    skip('flash_crash_reverse_yes_real_disabled')
    return
  }
  if (isFlashCrashSimulationOnlyWindow(signal)) {
    skip('flash_crash_window_real_order_disabled')
    return
  }
  if (!config.realOrderEnabled) {
    skip('real_order_disabled')
    return
  }

  if (isFlashCrashRestingLimitSignal(signal)) {
    let signalId: number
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
    } catch (error) {
      console.error('[WEATHER-SHADOW] flash crash signal write failed before resting order dispatch', {
        city: signal.cityName,
        signalKey: signal.signalKey,
        error,
      })
      return
    }

    const skipReason = await submitFlashCrashRestingLimitOrder(signalId, signal, config)
    if (skipReason) skip(skipReason)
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
