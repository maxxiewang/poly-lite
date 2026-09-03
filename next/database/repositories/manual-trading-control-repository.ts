import getDatabase, { checkpoint } from '../db'

export type ManualTradingControlRow = {
  condition_id: string
  asset_id: string
  event_slug: string
  title: string
  enabled: number
  created_at: string
  updated_at: string
}

let initialized = false

function normalized(value: string | null | undefined) {
  return value?.trim() ?? ''
}

class ManualTradingControlRepository {
  ensureTable() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS polymarket_manual_trading_controls (
        condition_id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        event_slug TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_polymarket_manual_trading_controls_asset
        ON polymarket_manual_trading_controls(asset_id, enabled);
    `)
    initialized = true
  }

  isConditionManaged(conditionId: string | null | undefined) {
    this.ensureTable()
    const value = normalized(conditionId)
    if (!value) return false
    const row = getDatabase().prepare(`SELECT 1 AS managed
      FROM polymarket_manual_trading_controls
      WHERE condition_id=? AND enabled=1 LIMIT 1`).get(value) as { managed: number } | undefined
    return Boolean(row?.managed)
  }

  isAssetManaged(assetId: string | null | undefined) {
    this.ensureTable()
    const value = normalized(assetId)
    if (!value) return false
    const row = getDatabase().prepare(`SELECT 1 AS managed
      FROM polymarket_manual_trading_controls
      WHERE asset_id=? AND enabled=1 LIMIT 1`).get(value) as { managed: number } | undefined
    return Boolean(row?.managed)
  }

  isManaged(input: { conditionId?: string | null; assetId?: string | null }) {
    return this.isConditionManaged(input.conditionId) || this.isAssetManaged(input.assetId)
  }

  listManagedConditionIds(conditionIds: string[]) {
    this.ensureTable()
    const values = Array.from(new Set(conditionIds.map(normalized).filter(Boolean)))
    if (!values.length) return new Set<string>()
    const placeholders = values.map(() => '?').join(', ')
    const rows = getDatabase().prepare(`SELECT condition_id
      FROM polymarket_manual_trading_controls
      WHERE enabled=1 AND condition_id IN (${placeholders})`).all(...values) as Array<{ condition_id: string }>
    return new Set(rows.map((row) => row.condition_id))
  }

  listManaged() {
    this.ensureTable()
    return getDatabase().prepare(`SELECT * FROM polymarket_manual_trading_controls
      WHERE enabled=1 ORDER BY updated_at DESC`).all() as ManualTradingControlRow[]
  }

  setManaged(input: {
    conditionId: string
    assetId: string
    eventSlug?: string | null
    title?: string | null
    enabled: boolean
  }) {
    this.ensureTable()
    const conditionId = normalized(input.conditionId)
    const assetId = normalized(input.assetId)
    if (!conditionId || !assetId) throw new Error('conditionId 和 assetId 不能为空')
    const now = new Date().toISOString()
    getDatabase().prepare(`INSERT INTO polymarket_manual_trading_controls (
      condition_id, asset_id, event_slug, title, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(condition_id) DO UPDATE SET
      asset_id=excluded.asset_id,
      event_slug=CASE WHEN excluded.event_slug='' THEN polymarket_manual_trading_controls.event_slug ELSE excluded.event_slug END,
      title=CASE WHEN excluded.title='' THEN polymarket_manual_trading_controls.title ELSE excluded.title END,
      enabled=excluded.enabled,
      updated_at=excluded.updated_at`)
      .run(conditionId, assetId, normalized(input.eventSlug), normalized(input.title), input.enabled ? 1 : 0, now, now)
    checkpoint()
    return { conditionId, assetId, enabled: input.enabled, updatedAt: now }
  }
}

export const manualTradingControlRepository = new ManualTradingControlRepository()
