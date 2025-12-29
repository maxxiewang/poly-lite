-- LLM 调用日志表
-- 执行: sqlite3 ../poly_data.db < scripts/init-llm-logs.sql
CREATE TABLE IF NOT EXISTS llm_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  event_title TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  user_prompt TEXT NOT NULL,
  response TEXT NOT NULL,
  reasoning TEXT,
  parsed_result TEXT NOT NULL,
  recommend INTEGER NOT NULL DEFAULT 0,
  direction TEXT,
  market_type TEXT,
  confidence INTEGER NOT NULL DEFAULT 0,
  analysis_summary TEXT,
  risk_warning TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  model_name TEXT NOT NULL DEFAULT 'unknown',
  created_at TEXT DEFAULT (datetime('now', '+8 hours'))
);

CREATE INDEX IF NOT EXISTS idx_llm_logs_event ON llm_logs(event_id);
CREATE INDEX IF NOT EXISTS idx_llm_logs_created ON llm_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_llm_logs_recommend ON llm_logs(recommend);
