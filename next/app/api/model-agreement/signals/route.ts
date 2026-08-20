import { NextRequest, NextResponse } from 'next/server'

import { modelAgreementTraderRepository } from '@/database/repositories/model-agreement-trader-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  try {
    const parsedLimit = Number(request.nextUrl.searchParams.get('limit') ?? '50')
    const parsedPage = Number(request.nextUrl.searchParams.get('page') ?? '1')
    const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(100, Math.floor(parsedLimit))) : 50
    const page = Number.isFinite(parsedPage) ? Math.max(1, Math.floor(parsedPage)) : 1
    const signals = modelAgreementTraderRepository.listRecentSignals(limit, (page - 1) * limit)
    const signalIds = signals.map((signal) => signal.id)
    const orderCounts = modelAgreementTraderRepository.listOrderCountsForSignals(signalIds)
    const latestFactorSnapshots = modelAgreementTraderRepository.listLatestFactorSnapshotsForSignals(signalIds)
    const orderCountBySignal = new Map(orderCounts.map((item) => [item.signal_id, item.total]))
    const latestFactorSnapshotBySignal = new Map(latestFactorSnapshots.map((snapshot) => [snapshot.signal_id, snapshot]))
    return NextResponse.json({
      success: true,
      page,
      limit,
      summary: modelAgreementTraderRepository.getDashboardSummary(),
      signals: signals.map((signal) => ({
        ...signal,
        order_count: orderCountBySignal.get(signal.id) ?? 0,
        latest_factor_snapshot: latestFactorSnapshotBySignal.get(signal.id) ?? null,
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
