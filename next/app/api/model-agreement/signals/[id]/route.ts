import { NextRequest, NextResponse } from 'next/server'

import { modelAgreementTraderRepository } from '@/database/repositories/model-agreement-trader-repository'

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
    const [orders, wuBlocks, factorSnapshots] = [
      modelAgreementTraderRepository.listOrdersForSignals([id]),
      modelAgreementTraderRepository.listWuBlocksForSignals([id]),
      modelAgreementTraderRepository.listFactorSnapshotsForSignals([id]),
    ]
    return NextResponse.json({
      success: true,
      signal: { ...signal, orders, wu_blocks: wuBlocks, factor_snapshots: factorSnapshots },
    })
  } catch (error) {
    console.error('[MODEL-AGREEMENT][API] failed to load signal details', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法加载信号详情',
    }, { status: 500 })
  }
}
