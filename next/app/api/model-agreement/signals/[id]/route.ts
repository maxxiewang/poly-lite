import { NextRequest, NextResponse } from 'next/server'

import { modelAgreementTraderRepository } from '@/database/repositories/model-agreement-trader-repository'
import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const id = Number(params.id)
  if (!Number.isInteger(id) || id < 1) {
    return NextResponse.json({ success: false, error: '无效的信号 ID' }, { status: 400 })
  }

  try {
    const signal = modelAgreementTraderRepository.getSignal(id)
    if (!signal) return NextResponse.json({ success: false, error: '未找到该信号' }, { status: 404 })
    const [orders, wuBlocks, factorSnapshots, fuseExits] = [
      modelAgreementTraderRepository.listOrdersForSignals([id]),
      modelAgreementTraderRepository.listWuBlocksForSignals([id]),
      modelAgreementTraderRepository.listFactorSnapshotsForSignals([id]),
      weatherPositionFuseRepository.listExitsForEventAsset(signal.event_slug, signal.execution_asset_id),
    ]
    const fuseOrders = weatherPositionFuseRepository.listOrdersForExits(fuseExits.map((exit) => exit.id))
    const fuseOrdersByExit = new Map<number, typeof fuseOrders>()
    for (const order of fuseOrders) {
      const rows = fuseOrdersByExit.get(order.exit_id) ?? []
      rows.push(order)
      fuseOrdersByExit.set(order.exit_id, rows)
    }
    return NextResponse.json({
      success: true,
      signal: {
        ...signal,
        orders,
        wu_blocks: wuBlocks,
        factor_snapshots: factorSnapshots,
        fuse_exits: fuseExits.map((exit) => ({ ...exit, orders: fuseOrdersByExit.get(exit.id) ?? [] })),
      },
    })
  } catch (error) {
    console.error('[MODEL-AGREEMENT][API] failed to load signal details', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法加载信号详情',
    }, { status: 500 })
  }
}
