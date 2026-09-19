import getDatabase, { checkpoint } from '../db'

export type HermesTradingAction = 'FAK_BUY' | 'FAK_SELL' | 'GTD_BUY' | 'GTD_SELL'
export type HermesTradingOrderStatus = 'PENDING' | 'SUBMITTED' | 'REJECTED' | 'UNKNOWN'

export type HermesTradingOrderRecord = {
  client_order_id: string
  action: HermesTradingAction
  token_id: string
  parameters_json: string
  status: HermesTradingOrderStatus
  order_id: string | null
  response_json: string | null
  error_code: string | null
  error_message: string | null
  created_at: string
  updated_at: string
}

let initialized = false

/**
 * Durable idempotency ledger for Hermes-originated live orders.  In
 * particular, a request left PENDING by a process crash is never resubmitted:
 * its exchange outcome is unknown and needs reconciliation rather than a
 * second order.
 */
class HermesTradingOrderRepository {
  ensureTable() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS hermes_trading_order_requests (
        client_order_id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        token_id TEXT NOT NULL,
        parameters_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'SUBMITTED', 'REJECTED', 'UNKNOWN')),
        order_id TEXT,
        response_json TEXT,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hermes_trading_order_requests_status
        ON hermes_trading_order_requests(status, updated_at);
    `)
    initialized = true
  }

  claim(input: { clientOrderId: string; action: HermesTradingAction; tokenId: string; parametersJson: string }) {
    this.ensureTable()
    const database = getDatabase()
    return database.transaction(() => {
      const existing = database.prepare(`SELECT * FROM hermes_trading_order_requests
        WHERE client_order_id=?`).get(input.clientOrderId) as HermesTradingOrderRecord | undefined
      if (existing) {
        if (existing.action !== input.action || existing.token_id !== input.tokenId || existing.parameters_json !== input.parametersJson) {
          throw new Error('clientOrderId 已用于不同订单；不得复用。')
        }
        return { isNew: false, record: existing }
      }
      const now = new Date().toISOString()
      database.prepare(`INSERT INTO hermes_trading_order_requests (
        client_order_id, action, token_id, parameters_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'PENDING', ?, ?)`)
        .run(input.clientOrderId, input.action, input.tokenId, input.parametersJson, now, now)
      const record = database.prepare(`SELECT * FROM hermes_trading_order_requests
        WHERE client_order_id=?`).get(input.clientOrderId) as HermesTradingOrderRecord
      return { isNew: true, record }
    })()
  }

  markSubmitted(clientOrderId: string, input: { orderId: string; responseJson: string }) {
    this.ensureTable()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`UPDATE hermes_trading_order_requests
      SET status='SUBMITTED', order_id=?, response_json=?, error_code=NULL, error_message=NULL, updated_at=?
      WHERE client_order_id=? AND status='PENDING'`)
      .run(input.orderId, input.responseJson, now, clientOrderId)
    if (result.changes !== 1) throw new Error('订单审计状态不再是 PENDING；未能确认提交结果。')
    checkpoint()
  }

  markFailure(clientOrderId: string, input: { status: 'REJECTED' | 'UNKNOWN'; code: string; message: string }) {
    this.ensureTable()
    const now = new Date().toISOString()
    getDatabase().prepare(`UPDATE hermes_trading_order_requests
      SET status=?, error_code=?, error_message=?, updated_at=?
      WHERE client_order_id=? AND status='PENDING'`)
      .run(input.status, input.code, input.message.slice(0, 1_000), now, clientOrderId)
    checkpoint()
  }
}

export const hermesTradingOrderRepository = new HermesTradingOrderRepository()
