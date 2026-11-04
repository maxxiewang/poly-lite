import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import path from 'node:path'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'

type FakOrderRequest = { tokenId: string; amount: number; maxSpend: number; maxPrice: number; orderType: 'FAK'; deadlineMs?: number; conditionId?: string }
type BuyGuard = { deadlineMs: number; conditionId: string; beforeSubmit: () => void }
type WarmV2ExecutionRequest = { action: 'warm-v2-execution'; conditionId: string }
type UserWsCredentialsRequest = { action: 'user-ws-credentials' }
type SellFakOrderRequest = { mode: 'market'; side: 'SELL'; tokenId: string; shares: number; minPrice: number; orderType: 'FAK' }
type GtdOrderRequest = { mode: 'limit'; side?: 'BUY' | 'SELL'; tokenId: string; price: number; size: number; expiration: number; postOnly?: boolean }
type CancelOrderRequest = { action: 'cancel'; orderId: string }
type CancelTokenOrdersRequest = { action: 'cancel-token-orders'; tokenId: string }
type FetchOrderRequest = { action: 'fetch'; orderId: string }
type ReconcileOrderRequest = { action: 'reconcile'; orderId: string; tokenId: string; attempts?: number; requestedShares?: number }
type AuditOrderRequest = { action: 'audit-order'; orderId: string; tokenId: string }
type AuditTokenRequest = { action: 'audit-token'; tokenId: string }
type DaemonOrderRequest = FakOrderRequest | WarmV2ExecutionRequest | UserWsCredentialsRequest | SellFakOrderRequest | GtdOrderRequest | CancelOrderRequest | CancelTokenOrdersRequest | FetchOrderRequest | ReconcileOrderRequest | AuditOrderRequest | AuditTokenRequest
type PendingOrder = { id: number; input: DaemonOrderRequest; beforeSubmit?: () => void; resolve: (value: unknown) => void; reject: (error: Error) => void }

/** Shared transport only. Strategy-specific risk checks stay outside this client. */
class PolymarketFakOrderClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private stderr = ''
  private nextId = 1
  private inFlight: PendingOrder | null = null
  private queue: PendingOrder[] = []

  place(input: Omit<FakOrderRequest, 'orderType'>, guard?: BuyGuard) {
    return new Promise<unknown>((resolve, reject) => {
      this.queue.push({ id: this.nextId++, input: { ...input, orderType: 'FAK', ...(guard ? { deadlineMs: guard.deadlineMs, conditionId: guard.conditionId } : {}) }, beforeSubmit: guard?.beforeSubmit, resolve, reject })
      this.process()
    })
  }

  warmV2Execution(input: Omit<WarmV2ExecutionRequest, 'action'>) {
    return this.enqueue({ action: 'warm-v2-execution', ...input })
  }

  userWsCredentials() {
    return this.enqueue({ action: 'user-ws-credentials' })
  }

  placeGtd(input: GtdOrderRequest) {
    return this.enqueue(input)
  }

  placeSellFak(input: Omit<SellFakOrderRequest, 'mode' | 'side' | 'orderType'>) {
    return this.enqueue({ mode: 'market', side: 'SELL', orderType: 'FAK', ...input })
  }

  cancel(input: CancelOrderRequest) {
    return this.enqueue(input)
  }

  cancelTokenOrders(input: CancelTokenOrdersRequest) {
    return this.enqueue(input)
  }

  fetch(input: FetchOrderRequest) {
    return this.enqueue(input)
  }

  reconcile(input: ReconcileOrderRequest) {
    return this.enqueue(input)
  }

  auditOrder(input: AuditOrderRequest) {
    return this.enqueue(input)
  }

  auditToken(input: AuditTokenRequest) {
    return this.enqueue(input)
  }

  private enqueue(input: DaemonOrderRequest) {
    return new Promise<unknown>((resolve, reject) => {
      this.queue.push({ id: this.nextId++, input, resolve, reject })
      this.process()
    })
  }

  private ensureChild() {
    if (this.child && !this.child.killed) return this.child
    this.buffer = ''
    this.stderr = ''
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts/polymarket-order-daemon.mjs')], {
      cwd: process.cwd(), env: process.env, stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => this.consumeStdout(chunk))
    child.stderr.on('data', (chunk) => { this.stderr = `${this.stderr}${chunk}`.slice(-4_000) })
    child.on('error', (error) => this.failChild(error))
    child.on('close', (code) => this.failChild(new Error(this.stderr.trim() || `polymarket-order-daemon exited with code ${code}`)))
    return child
  }

  private consumeStdout(chunk: string) {
    this.buffer += chunk
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (line) this.handleMessage(line)
      index = this.buffer.indexOf('\n')
    }
  }

  private handleMessage(line: string) {
    const pending = this.inFlight
    if (!pending) return
    try {
      const message = JSON.parse(line) as {
        id?: number
        ok?: boolean
        response?: unknown
        error?: { name?: string | null; message?: string; stack?: string | null; status?: number | null; code?: string | null; retryAfter?: number | null }
      }
      if (message.id !== pending.id) return
      this.inFlight = null
      if (message.ok) pending.resolve(message.response ?? null)
      else {
        const error = new Error(message.error?.stack || message.error?.message || 'polymarket-order-daemon failed') as Error & {
          status?: number
          code?: string
          retryAfter?: number
        }
        if (message.error?.name) error.name = message.error.name
        if (message.error?.status != null) error.status = message.error.status
        if (message.error?.code) error.code = message.error.code
        if (message.error?.retryAfter != null) error.retryAfter = message.error.retryAfter
        pending.reject(error)
      }
    } catch (error) {
      this.inFlight = null
      pending.reject(error instanceof Error ? error : new Error(String(error)))
    }
    this.process()
  }

  private failChild(error: Error) {
    this.child = null
    this.buffer = ''
    const pending = this.inFlight
    this.inFlight = null
    if (pending) pending.reject(error)
    if (this.queue.length) queueMicrotask(() => this.process())
  }

  private process() {
    if (this.inFlight || !this.queue.length) return
    const pending = this.queue.shift()
    if (!pending) return
    try { pending.beforeSubmit?.() } catch (error) {
      pending.reject(error instanceof Error ? error : new Error(String(error)))
      queueMicrotask(() => this.process())
      return
    }
    const child = this.ensureChild()
    this.inFlight = pending
    child.stdin.write(`${JSON.stringify({ id: pending.id, input: pending.input })}\n`, (error) => {
      if (!error) return
      if (this.inFlight?.id === pending.id) this.inFlight = null
      pending.reject(error)
      this.process()
    })
  }
}

const fakOrderClient = new PolymarketFakOrderClient()
// Liquidation must not wait behind a signal BUY in the shared daemon queue.
// It gets a dedicated v2 daemon so reverse SELL and new-direction BUY can be
// signed and posted concurrently while retaining per-daemon response ordering.
const liquidationFakOrderClient = new PolymarketFakOrderClient()

function manualTradingBlocked(tokenId: string) {
  return manualTradingControlRepository.isAssetManaged(tokenId)
    ? Promise.reject(new Error(`manual_trading_control: automated order blocked for token ${tokenId}`))
    : null
}

export function placePolymarketFakOrder(input: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }, guard?: BuyGuard) {
  const blocked = manualTradingBlocked(input.tokenId)
  if (blocked) return blocked
  // Manual control may access SQLite. Recheck the memory gate after that I/O,
  // and again when this request actually leaves the parent queue.
  try { guard?.beforeSubmit() } catch (error) { return Promise.reject(error) }
  return fakOrderClient.place(input, guard)
}

/**
 * Best-effort prewarm only. It never submits an order and is intentionally
 * separate from the durable signal claim path.
 */
export function warmPolymarketBuyExecution(input: { conditionId: string }) {
  return fakOrderClient.warmV2Execution(input)
}

export function warmPolymarketV2Execution(input: { conditionId: string }) {
  // BUY and reverse SELL use separate daemons so their submits can overlap.
  // Both must cache the market metadata before a strategy signal; otherwise
  // the first liquidation would re-fetch tick/neg-risk data in its hot path.
  return Promise.all([
    fakOrderClient.warmV2Execution(input),
    liquidationFakOrderClient.warmV2Execution(input),
  ]).then(([buy]) => buy)
}

/** Resolve configured or wallet-derived credentials without persisting them to disk. */
export async function resolvePolymarketUserWsCredentials() {
  const credentials = await fakOrderClient.userWsCredentials()
  if (!credentials || typeof credentials !== 'object') throw new Error('V2 daemon returned no User WS credentials')
  const record = credentials as Record<string, unknown>
  const apiKey = typeof record.apiKey === 'string' ? record.apiKey.trim() : ''
  const secret = typeof record.secret === 'string' ? record.secret.trim() : ''
  const passphrase = typeof record.passphrase === 'string' ? record.passphrase.trim() : ''
  if (!apiKey || !secret || !passphrase) throw new Error('V2 daemon returned incomplete User WS credentials')
  return { apiKey, secret, passphrase }
}

export function placePolymarketGtdOrder(input: { tokenId: string; price: number; size: number; expiration: number; postOnly?: boolean }) {
  const blocked = manualTradingBlocked(input.tokenId)
  if (blocked) return blocked
  return fakOrderClient.placeGtd({ mode: 'limit', ...input })
}

export function placePolymarketSellGtdOrder(input: { tokenId: string; price: number; size: number; expiration: number; postOnly?: boolean }) {
  const blocked = manualTradingBlocked(input.tokenId)
  if (blocked) return blocked
  return fakOrderClient.placeGtd({ mode: 'limit', side: 'SELL', ...input })
}

/** A price-protected SELL FAK. minPrice is signed, not an advisory quote. */
export function placePolymarketSellFakOrder(input: { tokenId: string; shares: number; minPrice: number }) {
  const blocked = manualTradingBlocked(input.tokenId)
  if (blocked) return blocked
  return liquidationFakOrderClient.placeSellFak(input)
}

export function cancelPolymarketOrder(input: { orderId: string }) {
  return fakOrderClient.cancel({ action: 'cancel', ...input })
}

export function cancelPolymarketTokenOrders(input: { tokenId: string }) {
  return fakOrderClient.cancelTokenOrders({ action: 'cancel-token-orders', ...input })
}

/** Read one CLOB order by its exchange order id. */
export function fetchPolymarketOrder(input: { orderId: string }) {
  return fakOrderClient.fetch({ action: 'fetch', ...input })
}

export function reconcilePolymarketOrder(input: { orderId: string; tokenId: string; attempts?: number; requestedShares?: number }) {
  return fakOrderClient.reconcile({ action: 'reconcile', ...input })
}

export function auditPolymarketOrder(input: { orderId: string; tokenId: string }) {
  return fakOrderClient.auditOrder({ action: 'audit-order', ...input })
}

export function auditPolymarketToken(input: { tokenId: string }) {
  return fakOrderClient.auditToken({ action: 'audit-token', ...input })
}
