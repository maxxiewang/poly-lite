import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'

import { strategyRuntimeControlRepository } from '@/database/repositories/strategy-runtime-control-repository'
import { CRYPTO_STRATEGY_CATALOG, type StrategyRuntimeState } from '@/services/strategy-control/strategy-catalog'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function controls() {
  const rows = new Map(strategyRuntimeControlRepository.list().map((row) => [row.strategy_key, row]))
  return CRYPTO_STRATEGY_CATALOG.map((strategy) => {
    const row = rows.get(strategy.key)
    return {
      ...strategy,
      state: row?.state ?? 'paused',
      version: row?.version ?? 0,
      changedBy: row?.changed_by ?? null,
      reason: row?.reason ?? null,
      updatedAt: row?.updated_at ?? null,
    }
  })
}

export async function GET() {
  try {
    return NextResponse.json({ success: true, controls: controls() })
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : '无法读取策略控制状态' }, { status: 503 })
  }
}

export async function PATCH(request: Request) {
  try {
    if (process.env.CRYPTO_STRATEGY_CONTROL_API_ENABLED?.trim().toLowerCase() !== 'true') {
      return NextResponse.json({ success: false, error: '策略控制 API 未启用' }, { status: 403 })
    }
    const origin = request.headers.get('origin')
    const host = request.headers.get('host')
    if (!origin || !host || new URL(origin).host !== host) {
      return NextResponse.json({ success: false, error: '策略控制请求来源无效' }, { status: 403 })
    }
    const body = await request.json() as {
      strategyKeys?: unknown
      state?: unknown
      changedBy?: unknown
      reason?: unknown
    }
    const strategyKeys = Array.isArray(body.strategyKeys)
      ? body.strategyKeys.filter((key): key is string => typeof key === 'string' && Boolean(key.trim()))
      : []
    const state = body.state as StrategyRuntimeState
    const changedBy = typeof body.changedBy === 'string' ? body.changedBy.trim() : ''
    const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
    if (!strategyKeys.length || (state !== 'running' && state !== 'paused') || !changedBy || !reason) {
      return NextResponse.json({ success: false, error: 'strategyKeys、state、changedBy 和 reason 参数无效' }, { status: 400 })
    }
    const updated = strategyRuntimeControlRepository.setStates({
      strategyKeys, state, changedBy, reason, batchId: randomUUID(),
    })
    return NextResponse.json({ success: true, updated, controls: controls() })
  } catch (error) {
    const message = error instanceof Error ? error.message : '策略控制更新失败'
    const status = /invalid|unknown|无效/i.test(message) ? 400 : 500
    console.error('[CRYPTO-STRATEGIES][CONTROL] update failed', error)
    return NextResponse.json({ success: false, error: message }, { status })
  }
}
