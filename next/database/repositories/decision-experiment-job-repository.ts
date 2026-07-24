import { checkpoint, getDatabase } from '../db'

export type DecisionExperimentJobStatus = 'queued' | 'running' | 'completed' | 'failed'

export type DecisionExperimentJob = {
  id: string
  cityId: number
  requestJson: string
  status: DecisionExperimentJobStatus
  resultJson: string | null
  error: string | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
}

type DbRow = {
  id: string
  city_id: number
  request_json: string
  status: DecisionExperimentJobStatus
  result_json: string | null
  error: string | null
  created_at: string
  started_at: string | null
  completed_at: string | null
}

function mapRow(row: DbRow): DecisionExperimentJob {
  return {
    id: row.id,
    cityId: row.city_id,
    requestJson: row.request_json,
    status: row.status,
    resultJson: row.result_json,
    error: row.error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  }
}

class DecisionExperimentJobRepository {
  private schemaEnsured = false

  ensureTables() {
    if (this.schemaEnsured) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS decision_experiment_jobs (
        id TEXT PRIMARY KEY,
        city_id INTEGER NOT NULL,
        request_json TEXT NOT NULL,
        status TEXT NOT NULL,
        result_json TEXT,
        error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_decision_experiment_jobs_city_created
      ON decision_experiment_jobs(city_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_decision_experiment_jobs_status
      ON decision_experiment_jobs(status, created_at DESC);
    `)
    this.schemaEnsured = true
  }

  create(id: string, cityId: number, requestJson: string): DecisionExperimentJob {
    this.ensureTables()
    getDatabase().prepare(`
      INSERT INTO decision_experiment_jobs (id, city_id, request_json, status, created_at)
      VALUES (?, ?, ?, 'queued', datetime('now', '+8 hours'))
    `).run(id, cityId, requestJson)
    checkpoint()
    return this.getById(id)!
  }

  getById(id: string): DecisionExperimentJob | null {
    this.ensureTables()
    const row = getDatabase().prepare('SELECT * FROM decision_experiment_jobs WHERE id = ?').get(id) as DbRow | undefined
    return row ? mapRow(row) : null
  }

  claim(id: string): boolean {
    this.ensureTables()
    const result = getDatabase().prepare(`
      UPDATE decision_experiment_jobs
      SET status = 'running', started_at = datetime('now', '+8 hours')
      WHERE id = ? AND status = 'queued'
    `).run(id)
    checkpoint()
    return result.changes === 1
  }

  complete(id: string, resultJson: string) {
    this.ensureTables()
    getDatabase().prepare(`
      UPDATE decision_experiment_jobs
      SET status = 'completed', result_json = ?, error = NULL, completed_at = datetime('now', '+8 hours')
      WHERE id = ?
    `).run(resultJson, id)
    checkpoint()
  }

  fail(id: string, error: string) {
    this.ensureTables()
    getDatabase().prepare(`
      UPDATE decision_experiment_jobs
      SET status = 'failed', error = ?, completed_at = datetime('now', '+8 hours')
      WHERE id = ?
    `).run(error, id)
    checkpoint()
  }
}

export const decisionExperimentJobRepository = new DecisionExperimentJobRepository()
