import { NextRequest, NextResponse } from 'next/server'

import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'
import { modelAgreementTraderRepository } from '@/database/repositories/model-agreement-trader-repository'
import { modelFuseReverseYesRepository } from '@/database/repositories/model-fuse-reverse-yes-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  try {
    const parsedLimit = Number(request.nextUrl.searchParams.get('limit') ?? '50')
    const parsedPage = Number(request.nextUrl.searchParams.get('page') ?? '1')
    const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(100, Math.floor(parsedLimit))) : 50
    const page = Number.isFinite(parsedPage) ? Math.max(1, Math.floor(parsedPage)) : 1
    const exits = weatherPositionFuseRepository.listRecentExits(limit, (page - 1) * limit)
    const orders = weatherPositionFuseRepository.listOrdersForExits(exits.map((exit) => exit.id))
    const reverseSignals = modelFuseReverseYesRepository.listForFuseExits(exits.map((exit) => exit.id))
    const reverseOrders = modelFuseReverseYesRepository.listOrdersForSignals(reverseSignals.map((signal) => signal.id))
    const ordersByExit = new Map<number, typeof orders>()
    for (const order of orders) {
      const rows = ordersByExit.get(order.exit_id) ?? []
      rows.push(order)
      ordersByExit.set(order.exit_id, rows)
    }
    const reverseOrdersBySignal = new Map<number, typeof reverseOrders>()
    for (const order of reverseOrders) {
      const rows = reverseOrdersBySignal.get(order.reverse_signal_id) ?? []
      rows.push(order)
      reverseOrdersBySignal.set(order.reverse_signal_id, rows)
    }
    const reverseByExit = new Map(reverseSignals.map((signal) => [signal.fuse_exit_id, {
      ...signal,
      orders: reverseOrdersBySignal.get(signal.id) ?? [],
    }]))
    const rawSummary = weatherPositionFuseRepository.getExitSummary()
    const eventFuseCutoffUtc = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
    const eventFuses = weatherPositionFuseRepository.listRecentEventFuses(100, eventFuseCutoffUtc)
    return NextResponse.json({
      success: true,
      page,
      limit,
      summary: {
        total: rawSummary.total ?? 0,
        exiting: rawSummary.exiting ?? 0,
        completed: rawSummary.completed ?? 0,
        attention: rawSummary.attention ?? 0,
        shadow: rawSummary.shadow ?? 0,
        locked: weatherPositionFuseRepository.countEventFuses(eventFuseCutoffUtc),
      },
      eventFuses,
      exits: exits.map((exit) => {
        const signal = exit.signal_id
          ? modelAgreementTraderRepository.getSignal(exit.signal_id)
          : modelAgreementTraderRepository.getLatestSignalForEventAsset(exit.event_slug, exit.asset_id)
        return {
          ...exit,
          orders: ordersByExit.get(exit.id) ?? [],
          signal_id: exit.signal_id ?? signal?.id ?? null,
          local_date: signal?.local_date ?? exit.local_date ?? null,
          bucket_label: signal?.bucket_label ?? exit.bucket_label ?? null,
          reverse_yes: reverseByExit.get(exit.id) ?? null,
        }
      }),
    })
  } catch (error) {
    console.error('[MODEL-AGREEMENT][API] failed to load fuse exits', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法加载天气熔断记录',
    }, { status: 500 })
  }
}
