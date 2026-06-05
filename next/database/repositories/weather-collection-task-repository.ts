import getDatabase from '../db'

export interface WeatherCollectionTaskInput {
  city_key: string
  city_name: string
  collector_key: string
  enabled?: boolean
  interval_minutes?: number
  note?: string | null
  config_json?: string | null
}

export interface WeatherCollectionTask {
  id?: number
  city_key: string
  city_name: string
  collector_key: string
  enabled: number
  interval_minutes: number
  note?: string | null
  last_collected_at?: string | null
  last_status?: string | null
  last_error?: string | null
  last_payload_json?: string | null
  config_json?: string | null
  created_at?: string
  updated_at?: string
}

let tablesInitialized = false

export class WeatherCollectionTaskRepository {
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS weather_collection_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_key TEXT NOT NULL UNIQUE,
        city_name TEXT NOT NULL,
        collector_key TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        interval_minutes INTEGER NOT NULL DEFAULT 10,
        note TEXT,
        last_collected_at TEXT,
        last_status TEXT,
        last_error TEXT,
        last_payload_json TEXT,
        config_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_weather_collection_tasks_enabled
        ON weather_collection_tasks(enabled, city_key);
    `)
    const columns = db.prepare(`PRAGMA table_info(weather_collection_tasks)`).all() as Array<{ name: string }>
    if (!columns.some((column) => column.name === 'last_payload_json')) {
      db.exec(`ALTER TABLE weather_collection_tasks ADD COLUMN last_payload_json TEXT`)
    }
    if (!columns.some((column) => column.name === 'config_json')) {
      db.exec(`ALTER TABLE weather_collection_tasks ADD COLUMN config_json TEXT`)
    }
  }

  upsertTask(input: WeatherCollectionTaskInput) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      INSERT INTO weather_collection_tasks (
        city_key, city_name, collector_key, enabled, interval_minutes, note, config_json, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(city_key) DO UPDATE SET
        city_name = excluded.city_name,
        collector_key = excluded.collector_key,
        enabled = excluded.enabled,
        interval_minutes = excluded.interval_minutes,
        note = excluded.note,
        config_json = excluded.config_json,
        updated_at = excluded.updated_at
    `).run(
      input.city_key,
      input.city_name,
      input.collector_key,
      input.enabled === false ? 0 : 1,
      input.interval_minutes ?? 10,
      input.note ?? null,
      input.config_json ?? null
    )
  }

  getEnabledTasks() {
    this.ensureTables()
    const db = getDatabase()
    return db
      .prepare(
        `SELECT *
         FROM weather_collection_tasks
         WHERE enabled = 1
         ORDER BY city_key ASC`
      )
      .all() as WeatherCollectionTask[]
  }

  getTaskByCity(cityKey: string) {
    this.ensureTables()
    const db = getDatabase()
    return db
      .prepare(
        `SELECT *
         FROM weather_collection_tasks
         WHERE city_key = ?
         LIMIT 1`
      )
      .get(cityKey) as WeatherCollectionTask | undefined
  }

  setTaskEnabled(cityKey: string, enabled: boolean) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      UPDATE weather_collection_tasks
      SET enabled = ?,
          updated_at = datetime('now')
      WHERE city_key = ?
    `).run(enabled ? 1 : 0, cityKey)
  }

  markTaskRun(
    cityKey: string,
    status: 'success' | 'error' | 'skipped',
    error?: string | null,
    payloadJson?: string | null
  ) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      UPDATE weather_collection_tasks
      SET last_collected_at = datetime('now'),
          last_status = ?,
          last_error = ?,
          last_payload_json = COALESCE(?, last_payload_json),
          updated_at = datetime('now')
      WHERE city_key = ?
    `).run(status, error ?? null, payloadJson ?? null, cityKey)
  }

  isDue(task: WeatherCollectionTask, now: Date = new Date()) {
    if (!task.last_collected_at) return true
    const last = new Date(`${task.last_collected_at.replace(' ', 'T')}Z`)
    if (!Number.isFinite(last.getTime())) return true
    const diffMinutes = (now.getTime() - last.getTime()) / 60000
    return diffMinutes >= task.interval_minutes
  }
}

export const weatherCollectionTaskRepository = new WeatherCollectionTaskRepository()
