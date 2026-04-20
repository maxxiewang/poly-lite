#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
CREATE TABLE IF NOT EXISTS tomorrow_tracked_cities (
  city_id INTEGER PRIMARY KEY,
  city_name TEXT NOT NULL,
  airport_code TEXT,
  timezone TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  interval_minutes INTEGER NOT NULL DEFAULT 20,
  last_requested_at_utc TEXT,
  next_requested_at_utc TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tomorrow_forecast_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id INTEGER NOT NULL,
  requested_at_utc TEXT NOT NULL,
  requested_at_local TEXT NOT NULL,
  target_local_date TEXT NOT NULL,
  today_high_temp_c REAL,
  peak_temp_c REAL,
  peak_time_local TEXT,
  source TEXT NOT NULL DEFAULT 'scheduled',
  raw_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tomorrow_forecast_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  city_id INTEGER NOT NULL,
  forecast_time_utc TEXT NOT NULL,
  forecast_time_local TEXT NOT NULL,
  forecast_local_date TEXT NOT NULL,
  temp_c REAL,
  apparent_c REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (run_id) REFERENCES tomorrow_forecast_runs(id)
);

CREATE INDEX IF NOT EXISTS idx_tomorrow_tracked_due
  ON tomorrow_tracked_cities(enabled, next_requested_at_utc);

CREATE INDEX IF NOT EXISTS idx_tomorrow_runs_city_date
  ON tomorrow_forecast_runs(city_id, target_local_date, requested_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_tomorrow_points_run
  ON tomorrow_forecast_points(run_id, forecast_time_utc);

SELECT 'tomorrow tables ready' AS status;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
