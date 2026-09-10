/**
 * Keeps the mandatory geographic trading check out of the signal-to-order
 * critical path. The worker performs the first check before observing markets,
 * then refreshes it opportunistically in the background.
 */
export class TradingEligibilityCache {
  private allowed: boolean | null = null
  private refreshAfterMs = 0
  private refreshPromise: Promise<boolean> | null = null

  constructor(
    private readonly check: () => Promise<boolean>,
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 5 * 60_000,
    private readonly retryAfterFailureMs = 60_000,
  ) {}

  async preflight() {
    const allowed = await this.refresh(true)
    if (!allowed) throw new Error('geographic eligibility check did not permit trading')
  }

  /** Starts a refresh only when needed; callers deliberately do not await it. */
  refreshInBackground() {
    if (this.now() < this.refreshAfterMs || this.refreshPromise) return
    void this.refresh(false).catch(() => undefined)
  }

  /** Never performs I/O. A signal may submit only after a successful preflight. */
  canSubmit() {
    return this.allowed === true
  }

  private async refresh(force: boolean) {
    if (!force && this.now() < this.refreshAfterMs) return this.allowed === true
    if (this.refreshPromise) return this.refreshPromise
    const pending = this.check()
      .then((allowed) => {
        this.allowed = allowed
        this.refreshAfterMs = this.now() + this.ttlMs
        return allowed
      })
      .catch((error) => {
        // Retain a previously successful result for the short retry window,
        // but do not spin a network request on every one-second worker pulse.
        this.refreshAfterMs = this.now() + this.retryAfterFailureMs
        throw error
      })
      .finally(() => { this.refreshPromise = null })
    this.refreshPromise = pending
    return pending
  }
}
