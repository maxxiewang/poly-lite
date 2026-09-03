import { NextResponse } from 'next/server'

import { fetchCurrentPolymarketPositions } from '@/services/polymarket/current-positions-client'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0)
}

export async function GET() {
  try {
    const wallet = (process.env.POLYMARKET_FUNDER_ADDRESS || process.env.POLYMARKET_WALLET_ADDRESS || '').trim()
    const positions = await fetchCurrentPolymarketPositions(wallet)
    const managedConditionIds = manualTradingControlRepository.listManagedConditionIds(
      positions.map((position) => position.conditionId),
    )
    const manualInterventions = manualTradingControlRepository.listManaged().map((control) => ({
      conditionId: control.condition_id,
      assetId: control.asset_id,
      eventSlug: control.event_slug,
      title: control.title,
      updatedAt: control.updated_at,
    }))
    return NextResponse.json({
      success: true,
      updatedAt: new Date().toISOString(),
      summary: {
        positionCount: positions.length,
        initialValue: sum(positions.map((position) => position.initialValue)),
        currentValue: sum(positions.map((position) => position.currentValue)),
        cashPnl: sum(positions.map((position) => position.cashPnl)),
      },
      positions: positions.map((position) => ({
        ...position,
        manualIntervention: managedConditionIds.has(position.conditionId),
      })),
      manualInterventions,
    })
  } catch (error) {
    console.error('[POLYMARKET][POSITIONS] failed to load current positions', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法加载当前持仓',
    }, { status: 502 })
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json() as {
      conditionId?: unknown
      assetId?: unknown
      eventSlug?: unknown
      title?: unknown
      enabled?: unknown
    }
    if (typeof body.conditionId !== 'string' || !body.conditionId.trim()
      || typeof body.assetId !== 'string' || !body.assetId.trim()
      || typeof body.enabled !== 'boolean') {
      return NextResponse.json({
        success: false,
        error: 'conditionId、assetId 和 enabled 参数无效',
      }, { status: 400 })
    }
    const control = manualTradingControlRepository.setManaged({
      conditionId: body.conditionId,
      assetId: body.assetId,
      eventSlug: typeof body.eventSlug === 'string' ? body.eventSlug : null,
      title: typeof body.title === 'string' ? body.title : null,
      enabled: body.enabled,
    })
    return NextResponse.json({ success: true, ...control })
  } catch (error) {
    console.error('[POLYMARKET][POSITIONS] failed to update manual intervention', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '人工接管状态更新失败',
    }, { status: 500 })
  }
}
