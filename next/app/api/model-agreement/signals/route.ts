import { NextRequest, NextResponse } from 'next/server'

import { modelAgreementTraderRepository } from '@/database/repositories/model-agreement-trader-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  try {
    const limit = Number(request.nextUrl.searchParams.get('limit') ?? '200')
    const signals = modelAgreementTraderRepository.listRecentSignals(limit)
    const orders = modelAgreementTraderRepository.listOrdersForSignals(signals.map((signal) => signal.id))
    const wuBlocks = modelAgreementTraderRepository.listWuBlocksForSignals(signals.map((signal) => signal.id))
    const factorSnapshots = modelAgreementTraderRepository.listFactorSnapshotsForSignals(signals.map((signal) => signal.id))
    const ordersBySignal = new Map<number, typeof orders>()
    orders.forEach((order) => {
      const current = ordersBySignal.get(order.signal_id) ?? []
      current.push(order)
      ordersBySignal.set(order.signal_id, current)
    })
    const wuBlocksBySignal = new Map<number, typeof wuBlocks>()
    wuBlocks.forEach((block) => {
      const current = wuBlocksBySignal.get(block.signal_id) ?? []
      current.push(block)
      wuBlocksBySignal.set(block.signal_id, current)
    })
    const factorSnapshotsBySignal = new Map<number, typeof factorSnapshots>()
    factorSnapshots.forEach((snapshot) => {
      const current = factorSnapshotsBySignal.get(snapshot.signal_id) ?? []
      current.push(snapshot)
      factorSnapshotsBySignal.set(snapshot.signal_id, current)
    })
    return NextResponse.json({
      success: true,
      summary: modelAgreementTraderRepository.getDashboardSummary(),
      signals: signals.map((signal) => ({
        ...signal,
        orders: ordersBySignal.get(signal.id) ?? [],
        wu_blocks: wuBlocksBySignal.get(signal.id) ?? [],
        factor_snapshots: factorSnapshotsBySignal.get(signal.id) ?? [],
        latest_factor_snapshot: factorSnapshotsBySignal.get(signal.id)?.[0] ?? null,
      })),
    })
  } catch (error) {
    console.error('[MODEL-AGREEMENT][API] failed to load signals', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法加载三源保守下限交易记录',
    }, { status: 500 })
  }
}
