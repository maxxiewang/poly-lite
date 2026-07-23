import { checkpoint, getDatabase } from '../db'

export type LlmInteractionStatus = 'success' | 'error' | 'skipped'

export type LlmInteractionLogInput = {
  traceId: string
  featureKey: string
  templateKey: string
  templateVersion: string
  templateVariant?: string | null
  runGroup?: string | null
  provider?: string | null
  modelName?: string | null
  cityId?: number | null
  cityName?: string | null
  stationIcao?: string | null
  requestJson: string
  messagesJson: string
  responseText?: string | null
  parsedJson?: string | null
  status: LlmInteractionStatus
  error?: string | null
  durationMs?: number | null
  promptTokens?: number | null
  completionTokens?: number | null
  totalTokens?: number | null
  metadataJson?: string | null
  reservedText1?: string | null
  reservedText2?: string | null
  reservedJson1?: string | null
  reservedJson2?: string | null
}

export type LlmInteractionLogRow = LlmInteractionLogInput & {
  id: number
  createdAt: string
  updatedAt: string
}

type DbRow = {
  id: number
  trace_id: string
  feature_key: string
  template_key: string
  template_version: string
  template_variant: string | null
  run_group: string | null
  provider: string | null
  model_name: string | null
  city_id: number | null
  city_name: string | null
  station_icao: string | null
  request_json: string
  messages_json: string
  response_text: string | null
  parsed_json: string | null
  status: LlmInteractionStatus
  error: string | null
  duration_ms: number | null
  prompt_tokens: number | null
  completion_tokens: number | null
  total_tokens: number | null
  metadata_json: string | null
  reserved_text_1: string | null
  reserved_text_2: string | null
  reserved_json_1: string | null
  reserved_json_2: string | null
  created_at: string
  updated_at: string
}

function mapRow(row: DbRow): LlmInteractionLogRow {
  return {
    id: row.id,
    traceId: row.trace_id,
    featureKey: row.feature_key,
    templateKey: row.template_key,
    templateVersion: row.template_version,
    templateVariant: row.template_variant,
    runGroup: row.run_group,
    provider: row.provider,
    modelName: row.model_name,
    cityId: row.city_id,
    cityName: row.city_name,
    stationIcao: row.station_icao,
    requestJson: row.request_json,
    messagesJson: row.messages_json,
    responseText: row.response_text,
    parsedJson: row.parsed_json,
    status: row.status,
    error: row.error,
    durationMs: row.duration_ms,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    totalTokens: row.total_tokens,
    metadataJson: row.metadata_json,
    reservedText1: row.reserved_text_1,
    reservedText2: row.reserved_text_2,
    reservedJson1: row.reserved_json_1,
    reservedJson2: row.reserved_json_2,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

class LlmInteractionRepository {
  private schemaEnsured = false

  ensureTables() {
    if (this.schemaEnsured) return
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS llm_interaction_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trace_id TEXT NOT NULL,
        feature_key TEXT NOT NULL,
        template_key TEXT NOT NULL,
        template_version TEXT NOT NULL,
        template_variant TEXT,
        run_group TEXT,
        provider TEXT,
        model_name TEXT,
        city_id INTEGER,
        city_name TEXT,
        station_icao TEXT,
        request_json TEXT NOT NULL,
        messages_json TEXT NOT NULL,
        response_text TEXT,
        parsed_json TEXT,
        status TEXT NOT NULL,
        error TEXT,
        duration_ms INTEGER,
        prompt_tokens INTEGER,
        completion_tokens INTEGER,
        total_tokens INTEGER,
        metadata_json TEXT,
        reserved_text_1 TEXT,
        reserved_text_2 TEXT,
        reserved_json_1 TEXT,
        reserved_json_2 TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', '+8 hours'))
      );
      CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_feature_created ON llm_interaction_logs(feature_key, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_template_created ON llm_interaction_logs(template_key, template_version, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_city_created ON llm_interaction_logs(city_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_station_created ON llm_interaction_logs(station_icao, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_trace ON llm_interaction_logs(trace_id);
    `)
    this.schemaEnsured = true
  }

  save(input: LlmInteractionLogInput): number {
    this.ensureTables()
    const db = getDatabase()
    const result = db.prepare(`
      INSERT INTO llm_interaction_logs (
        trace_id, feature_key, template_key, template_version, template_variant, run_group,
        provider, model_name, city_id, city_name, station_icao, request_json, messages_json,
        response_text, parsed_json, status, error, duration_ms, prompt_tokens, completion_tokens,
        total_tokens, metadata_json, reserved_text_1, reserved_text_2, reserved_json_1, reserved_json_2,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '+8 hours'), datetime('now', '+8 hours'))
    `).run(
      input.traceId,
      input.featureKey,
      input.templateKey,
      input.templateVersion,
      input.templateVariant ?? null,
      input.runGroup ?? null,
      input.provider ?? null,
      input.modelName ?? null,
      input.cityId ?? null,
      input.cityName ?? null,
      input.stationIcao ?? null,
      input.requestJson,
      input.messagesJson,
      input.responseText ?? null,
      input.parsedJson ?? null,
      input.status,
      input.error ?? null,
      input.durationMs ?? null,
      input.promptTokens ?? null,
      input.completionTokens ?? null,
      input.totalTokens ?? null,
      input.metadataJson ?? null,
      input.reservedText1 ?? null,
      input.reservedText2 ?? null,
      input.reservedJson1 ?? null,
      input.reservedJson2 ?? null,
    )
    checkpoint()
    return result.lastInsertRowid as number
  }

  updateParsedJson(id: number, parsedJson: string, reservedText1?: string | null) {
    this.ensureTables()
    getDatabase().prepare(`
      UPDATE llm_interaction_logs
      SET parsed_json = ?,
          reserved_text_1 = COALESCE(?, reserved_text_1),
          updated_at = datetime('now', '+8 hours')
      WHERE id = ?
    `).run(parsedJson, reservedText1 ?? null, id)
    checkpoint()
  }

  list(filters: {
    featureKey?: string | null
    featureKeyPrefix?: string | null
    templateKey?: string | null
    templateVersion?: string | null
    runGroup?: string | null
    cityId?: number | null
    stationIcao?: string | null
    limit?: number
  } = {}): LlmInteractionLogRow[] {
    this.ensureTables()
    const where: string[] = []
    const params: Array<string | number> = []
    if (filters.featureKey) {
      where.push('feature_key = ?')
      params.push(filters.featureKey)
    }
    if (filters.featureKeyPrefix) {
      where.push('feature_key LIKE ?')
      params.push(`${filters.featureKeyPrefix}%`)
    }
    if (filters.templateKey) {
      where.push('template_key = ?')
      params.push(filters.templateKey)
    }
    if (filters.templateVersion) {
      where.push('template_version = ?')
      params.push(filters.templateVersion)
    }
    if (filters.runGroup) {
      where.push('run_group = ?')
      params.push(filters.runGroup)
    }
    if (typeof filters.cityId === 'number' && Number.isFinite(filters.cityId)) {
      where.push('city_id = ?')
      params.push(filters.cityId)
    }
    if (filters.stationIcao) {
      where.push('station_icao = ?')
      params.push(filters.stationIcao)
    }
    const limit = Math.min(Math.max(Math.floor(filters.limit ?? 20), 1), 100)
    params.push(limit)
    const rows = getDatabase().prepare(`
      SELECT * FROM llm_interaction_logs
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(...params) as DbRow[]
    return rows.map(mapRow)
  }

  getById(id: number): LlmInteractionLogRow | null {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT * FROM llm_interaction_logs WHERE id = ?`).get(id) as DbRow | undefined
    return row ? mapRow(row) : null
  }
}

export const llmInteractionRepository = new LlmInteractionRepository()
