import type { Market } from './strategy'
import type { OrderJournal } from './journal'
import { placeWeatherEntryPair, placePolymarketFakOrder } from '../services/polymarket/fak-order-client'

export type Sizing = { earlyUsd: number; earlyShares: number; regularUsd: number; regularShares: number }
export function orderSize(city: Market['city'], sizing: Sizing, at: number) {
  const hour = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: city.timezone, hour: '2-digit', hourCycle: 'h23',
  }).format(at))
  const early = hour < 8
  return {
    amount: early ? sizing.earlyUsd : sizing.regularUsd,
    shares: city.tier === 'A' ? (early ? sizing.earlyShares : sizing.regularShares) : 0,
    early,
  }
}

const client = { pair: placeWeatherEntryPair, fak: placePolymarketFakOrder }
type Submission = {
  journal: OrderJournal; key: string; signalId: string; tokenId: string; signingVersion: 2 | 3
  amount: number; maxPrice: number; guard: Parameters<typeof placeWeatherEntryPair>[1]
  gtd?: { price: number; shares: number; expiresAt: number }
}

// Reserve both legs in one transaction. Never retry an ambiguous submission.
export async function submitMechanicalOrder(plan: Submission, api = client) {
  const { journal, key, signalId, tokenId, signingVersion, amount, maxPrice, guard, gtd } = plan
  guard.beforeSubmit()
  if (journal.claim(key, signalId, tokenId, amount, gtd) !== 'claimed') return 'duplicate'
  const input = { tokenId, signingVersion, amount, maxSpend: amount, maxPrice }
  try {
    if (gtd) {
      await api.pair({ ...input, gtd }, guard, result => journal.recordPair(key, result.fak, result.gtd))
    } else {
      const result = await api.fak(input, guard) as { orderId?: string; status?: string }
      if (!result?.orderId) throw new Error('missing_order_id')
      journal.update(key, 'acknowledged', result.orderId, { status: result.status })
    }
    return 'submitted'
  } catch (error) {
    const known = error instanceof Error && ['OrderNotSentError', 'RequestRejectedError'].includes(error.name)
    const details = { stage: 'submit', reason: known ? error.name : 'check_order_status' }
    journal.update(key, known ? 'closed' : 'unknown', null, details)
    if (gtd) journal.updateGtd(key, known ? 'rejected' : 'unknown', null, details)
    throw error
  }
}
