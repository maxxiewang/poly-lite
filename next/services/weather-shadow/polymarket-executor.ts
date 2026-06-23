import { spawn } from 'node:child_process'
import path from 'node:path'
import { weatherShadowRepository } from '@/database/repositories/weather-shadow-repository'
import type { WeatherShadowSignalInput } from './types'

type ExecutionConfig = {
  enabled: boolean
  executeEarly: boolean
  executeFormal: boolean
  executeFlashCrash: boolean
  notionalUsd: number
  maxSpendUsd: number
  orderType: 'FAK' | 'FOK'
  oneTradePerSignal: boolean
  earlyMaxPrice: number
  formalMaxPrice: number
  flashCrashMaxPrice: number
  flashCrashMinNoBidForReal: number
  flashCrashNextYesMin: number
  flashCrashNextYesLead: number
  flashCrashSkipRealCities: string[]
  dailyMaxNotionalUsd: number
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
    enabled: boolEnv('WEATHER_SHADOW_EXECUTION_ENABLED', false),
    executeEarly: boolEnv('WEATHER_SHADOW_EXECUTE_EARLY', true),
    executeFormal: boolEnv('WEATHER_SHADOW_EXECUTE_FORMAL', true),
    executeFlashCrash: boolEnv('WEATHER_SHADOW_EXECUTE_FLASH_CRASH', true),
    notionalUsd: numberEnv('WEATHER_SHADOW_ORDER_USD', 1),
    maxSpendUsd: numberEnv('WEATHER_SHADOW_MAX_SPEND_USD', 1.05),
    orderType: orderTypeEnv(),
    oneTradePerSignal: boolEnv('WEATHER_SHADOW_ONE_TRADE_PER_SIGNAL', true),
    earlyMaxPrice: numberEnv('WEATHER_SHADOW_MAX_EARLY_PRICE', 0.8),
    formalMaxPrice: numberEnv('WEATHER_SHADOW_MAX_FORMAL_PRICE', 0.85),
    flashCrashMaxPrice: numberEnv('WEATHER_SHADOW_MAX_FLASH_CRASH_PRICE', 0.9),
    flashCrashMinNoBidForReal: numberEnv('WEATHER_SHADOW_FLASH_CRASH_MIN_NO_BID_FOR_REAL', 0.6),
    flashCrashNextYesMin: numberEnv('WEATHER_SHADOW_FLASH_CRASH_NEXT_YES_MIN', 0.4),
    flashCrashNextYesLead: numberEnv('WEATHER_SHADOW_FLASH_CRASH_NEXT_YES_LEAD', 0.08),
    flashCrashSkipRealCities: listEnv('WEATHER_SHADOW_FLASH_CRASH_SKIP_REAL_CITIES'),
    dailyMaxNotionalUsd: numberEnv('WEATHER_SHADOW_DAILY_MAX_NOTIONAL_USD', 10),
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

function isFlashCrashLateMinute(signal: WeatherShadowSignalInput) {
  const date = signal.triggeredAt ? new Date(signal.triggeredAt) : new Date()
  if (Number.isNaN(date.getTime())) return false
  const minute = date.getMinutes()
  return minute >= 1 && minute <= 5
}

function placePolymarketOrder(input: { tokenId: string; amount: number; maxSpend: number; orderType: 'FAK' | 'FOK' }) {
  return new Promise<unknown>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts/polymarket-place-order.mjs')], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `polymarket-place-order exited with code ${code}`))
        return
      }
      try {
        resolve(stdout.trim() ? JSON.parse(stdout) : null)
      } catch (error) {
        reject(new Error(`Invalid polymarket-place-order response: ${errorMessage(error)}; stdout=${stdout}`))
      }
    })
    child.stdin.end(JSON.stringify(input))
  })
}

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

export async function executeWeatherShadowSignal(signalId: number, signal: WeatherShadowSignalInput) {
  const config = executionConfig()
  const record = baseOrderRecord(signalId, signal, config)

  if (config.oneTradePerSignal && weatherShadowRepository.hasOrderForSignal(signalId)) return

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

  if (!config.enabled) {
    skip('execution_disabled')
    return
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
  if (record.signalType === 'flash_crash' && isFlashCrashLateMinute(signal)) {
    skip('flash_crash_late_minute_simulation_only')
    return
  }
  if (
    record.signalType === 'flash_crash' &&
    (signal.oldNoNow == null || signal.oldNoNow < config.flashCrashMinNoBidForReal)
  ) {
    skip('flash_crash_no_bid_too_low')
    return
  }
  if (record.signalType === 'flash_crash' && reasonValue(signal, 'flash_is_lowest_line') !== 'true') {
    skip('flash_crash_not_lowest_line')
    return
  }
  if (record.signalType === 'flash_crash') {
    const nextYesBid = numberReasonValue(signal, 'flash_next_yes_bid')
    const nextYesLead = numberReasonValue(signal, 'flash_next_yes_lead')
    if (
      nextYesBid == null ||
      nextYesLead == null ||
      nextYesBid < config.flashCrashNextYesMin ||
      nextYesLead < config.flashCrashNextYesLead
    ) {
      skip('flash_crash_next_line_not_confirmed')
      return
    }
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
  const usedToday = weatherShadowRepository.getTodayExecutedNotional()
  if (usedToday + config.notionalUsd > config.dailyMaxNotionalUsd) {
    skip('daily_max_notional_reached')
    return
  }

  const attemptedAt = new Date().toISOString()
  weatherShadowRepository.upsertOrder({
    ...record,
    status: 'pending',
    reason: 'placing_market_order',
    response: null,
    error: null,
    attemptedAt,
  })

  try {
    const response = await placePolymarketOrder({
      tokenId: signal.oldNoAssetId,
      amount: config.notionalUsd,
      maxSpend: config.maxSpendUsd,
      orderType: config.orderType,
    })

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
