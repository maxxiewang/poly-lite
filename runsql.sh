#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- 天气采集控制表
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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_weather_collection_tasks_enabled
  ON weather_collection_tasks(enabled, city_key);

INSERT INTO weather_collection_tasks (
  city_key, city_name, collector_key, enabled, interval_minutes, note, updated_at
)
VALUES (
  'chengdu', 'Chengdu', 'chengdu', 0, 10, '成都天气升温链采集任务', datetime('now')
)
ON CONFLICT(city_key) DO UPDATE SET
  city_name = excluded.city_name,
  collector_key = excluded.collector_key,
  interval_minutes = excluded.interval_minutes,
  note = excluded.note,
  updated_at = excluded.updated_at;

"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
