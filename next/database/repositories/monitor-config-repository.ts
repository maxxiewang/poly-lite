import getDatabase from '../db'

export interface MonitorConfig {
  market: string        // 联赛: NBA, NFL, Soccer, MLB, NHL
  enabled: number       // 是否启用: 0=停止, 1=启用
  min_score: number     // 最低分数阈值
  updated_at?: string
}

export class MonitorConfigRepository {
  // 获取所有配置
  getAll(): MonitorConfig[] {
    const db = getDatabase()
    const stmt = db.prepare(`SELECT * FROM monitor_config ORDER BY market`)
    return stmt.all() as MonitorConfig[]
  }

  // 获取启用的配置
  getEnabled(): MonitorConfig[] {
    const db = getDatabase()
    const stmt = db.prepare(`SELECT * FROM monitor_config WHERE enabled = 1 ORDER BY market`)
    return stmt.all() as MonitorConfig[]
  }

  // 更新或插入配置
  upsert(config: MonitorConfig): void {
    const db = getDatabase()
    const now = new Date().toISOString()
    const stmt = db.prepare(`
      INSERT INTO monitor_config (market, enabled, min_score, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(market) DO UPDATE SET
        enabled = excluded.enabled,
        min_score = excluded.min_score,
        updated_at = excluded.updated_at
    `)
    stmt.run(config.market, config.enabled, config.min_score, now)
  }

  // 批量更新配置
  batchUpsert(configs: MonitorConfig[]): void {
    const db = getDatabase()
    const now = new Date().toISOString()
    const stmt = db.prepare(`
      INSERT INTO monitor_config (market, enabled, min_score, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(market) DO UPDATE SET
        enabled = excluded.enabled,
        min_score = excluded.min_score,
        updated_at = excluded.updated_at
    `)
    const upsertAll = db.transaction(() => {
      for (const config of configs) {
        stmt.run(config.market, config.enabled, config.min_score, now)
      }
    })
    upsertAll()
  }
}

export const monitorConfigRepository = new MonitorConfigRepository()
