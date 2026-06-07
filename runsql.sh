#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

CREATE TABLE IF NOT EXISTS weather_city_daily_remarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id INTEGER NOT NULL,
  target_local_date TEXT NOT NULL,
  remark TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_id, target_local_date),
  FOREIGN KEY (city_id) REFERENCES weather_cities(id)
);

CREATE INDEX IF NOT EXISTS idx_weather_city_daily_remarks_date
  ON weather_city_daily_remarks(target_local_date, city_id);

SQL
