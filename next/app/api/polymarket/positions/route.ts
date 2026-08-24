import { NextResponse } from 'next/server'

import { fetchCurrentPolymarketPositions } from '@/services/polymarket/current-positions-client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0)
}

export async function GET() {
  try {
    const wallet = (process.env.POLYMARKET_FUNDER_ADDRESS || process.env.POLYMARKET_WALLET_ADDRESS || '').trim()
    const positions = await fetchCurrentPolymarketPositions(wallet)
    return NextResponse.json({
      success: true,
      updatedAt: new Date().toISOString(),
      summary: {
        positionCount: positions.length,
        initialValue: sum(positions.map((position) => position.initialValue)),
        currentValue: sum(positions.map((position) => position.currentValue)),
        cashPnl: sum(positions.map((position) => position.cashPnl)),
      },
      positions,
    })
  } catch (error) {
    console.error('[POLYMARKET][POSITIONS] failed to load current positions', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法加载当前持仓',
    }, { status: 502 })
  }
}
