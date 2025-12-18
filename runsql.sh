#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
-- =======================
-- 确保表存在（北京时间默认值）
CREATE TABLE IF NOT EXISTS llm_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  event_title TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  user_prompt TEXT NOT NULL,
  response TEXT NOT NULL,
  parsed_result TEXT NOT NULL,
  recommend INTEGER NOT NULL DEFAULT 0,
  direction TEXT,
  market_type TEXT,
  confidence INTEGER NOT NULL DEFAULT 0,
  analysis_summary TEXT,
  risk_warning TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now', '+8 hours'))
);
CREATE INDEX IF NOT EXISTS idx_llm_logs_event ON llm_logs(event_id);
CREATE INDEX IF NOT EXISTS idx_llm_logs_created ON llm_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_llm_logs_recommend ON llm_logs(recommend);

-- =======================
-- 迁移旧表以更新 created_at 默认值
DROP TABLE IF EXISTS llm_logs_tmp;
CREATE TABLE llm_logs_tmp (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  event_title TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  user_prompt TEXT NOT NULL,
  response TEXT NOT NULL,
  parsed_result TEXT NOT NULL,
  recommend INTEGER NOT NULL DEFAULT 0,
  direction TEXT,
  market_type TEXT,
  confidence INTEGER NOT NULL DEFAULT 0,
  analysis_summary TEXT,
  risk_warning TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now', '+8 hours'))
);
INSERT INTO llm_logs_tmp (
  id, event_id, event_title, system_prompt, user_prompt, response,
  parsed_result, recommend, direction, market_type, confidence,
  analysis_summary, risk_warning, duration_ms, created_at
)
SELECT
  id, event_id, event_title, system_prompt, user_prompt, response,
  parsed_result, recommend, direction, market_type, confidence,
  analysis_summary, risk_warning, duration_ms, created_at
FROM llm_logs;
DROP TABLE llm_logs;
ALTER TABLE llm_logs_tmp RENAME TO llm_logs;
CREATE INDEX IF NOT EXISTS idx_llm_logs_event ON llm_logs(event_id);
CREATE INDEX IF NOT EXISTS idx_llm_logs_created ON llm_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_llm_logs_recommend ON llm_logs(recommend);
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"