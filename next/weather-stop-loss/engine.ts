import { orderId, sellShares, shouldTrigger, type Book } from './logic'
import { StopStore, type StopPosition } from './store'

export type StopDependencies = {
  book(token: string): Promise<Book>
  balance(token: string): Promise<number>
  openOrders(token: string): Promise<unknown[]>
  sell(token: string, shares: number, floor: number, attempt: string): Promise<unknown>
  reconcile(token: string, id: string, shares: number): Promise<{ terminal: boolean; filled: number | null }>
  blocked(token: string): boolean
}
export class StopEngine {
  constructor(readonly store: StopStore, readonly deps: StopDependencies) {}
  private note(p: StopPosition, note: string) {
    if (p.note !== note) this.store.event(p.wallet,p.token,note)
    this.store.save({ ...p,note })
  }
  async step(wallet: string, token: string) {
    let p = this.store.get(wallet,token)
    if (!p || p.state === 'done') return
    if (p.state === 'submitting' || p.state === 'unknown') {
      // No order id: an interrupted submission cannot safely be repeated.
      this.note({ ...p,state: 'unknown' },'submission_unknown_manual_review')
      return
    }
    if (p.state === 'reconciling') {
      if (!p.order_id || !p.attempt) throw new Error('invalid_reconciliation_state')
      const r = await this.deps.reconcile(token,p.order_id,p.requested)
      if (!r.terminal || r.filled === null) { this.note(p,'awaiting_order_finality'); return }
      if (!Number.isFinite(r.filled) || r.filled < 0 || r.filled > p.requested+1e-6) throw new Error('invalid_fill')
      const remaining = Math.max(0,p.remaining-r.filled)
      const next = { ...p,remaining,state: remaining < .01 ? 'done' as const : 'exiting' as const,note: '',order_id: null,attempt: null }
      this.store.db.transaction(() => {
        this.store.save(next)
        this.store.release(wallet,token,p!.attempt!)
        this.store.event(wallet,token,'order_reconciled',{ filled: r.filled,remaining,orderId: p!.order_id })
      }).immediate()
      return
    }
    if (this.deps.blocked(token)) { this.note(p,'manual_control_paused'); return }
    if (this.store.unresolvedExternal(token)) { this.note(p,'external_order_history_unknown'); return }
    if (this.store.lock(wallet,token)) { this.note(p,'other_execution_pending'); return }
    const book = await this.deps.book(token)
    if (book.bid === null) { this.note(p,'empty_bid_book'); return }
    if (p.state === 'watching') {
      if (!shouldTrigger(book)) { if (p.note) this.note(p,''); return }
      const confirmed = await this.deps.book(token)
      if (!shouldTrigger(confirmed)) return
      p = { ...p,state: 'exiting',note: '' }
      this.store.save(p)
      this.store.event(wallet,token,'stop_triggered',{ bestBid: confirmed.bid,threshold: .30 })
    }
    // Once latched, a bounce does not cancel liquidation. Never cancel other users' orders.
    if ((await this.deps.openOrders(token)).length) { this.note(p,'open_orders_block_exit'); return }
    const available = await this.deps.balance(token)
    if (!Number.isFinite(available) || available < 0) throw new Error('invalid_balance')
    // A zero API balance alone is not evidence of a successful stop fill.
    if (available < .01) { this.note(p,'no_sellable_balance'); return }
    const latest = await this.deps.book(token)
    if (latest.bid === null) { this.note(p,'empty_bid_book'); return }
    const shares = sellShares(p.remaining,available)
    if (shares < latest.minSize) { this.note(p,'remaining_below_market_minimum'); return }
    if (this.deps.blocked(token)) { this.note(p,'manual_control_paused'); return }
    const claimed = this.store.claimAttempt(p,shares)
    if (!claimed) return
    try {
      const response = await this.deps.sell(token,shares,latest.tick,claimed.attempt!)
      const id = orderId(response)
      if (!id) throw new Error('missing_order_id')
      this.store.save({ ...claimed,state: 'reconciling',order_id: id })
      this.store.event(wallet,token,'sell_submitted',{ orderId: id,shares,minPrice: latest.tick })
    } catch (error) {
      const rejected = error instanceof Error && ['RequestRejectedError','OrderNotSentError'].includes(error.name)
      // Explicit rejection permits another attempt on the next cycle; any ambiguous result stays locked.
      this.store.db.transaction(() => {
        this.store.save({ ...claimed,state: rejected ? 'exiting' : 'unknown',note: rejected ? 'order_rejected' : 'submission_unknown_manual_review' })
        if (rejected) this.store.release(wallet,token,claimed.attempt!)
        this.store.event(wallet,token,rejected ? 'order_rejected' : 'submission_unknown')
      }).immediate()
    }
  }
}
