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

CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_feature_created
  ON llm_interaction_logs(feature_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_template_created
  ON llm_interaction_logs(template_key, template_version, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_city_created
  ON llm_interaction_logs(city_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_station_created
  ON llm_interaction_logs(station_icao, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_llm_interaction_logs_trace
  ON llm_interaction_logs(trace_id);
