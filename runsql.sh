#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

CREATE TABLE IF NOT EXISTS seniverse_hourly_forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_key TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'seniverse',
  forecast_hours TEXT NOT NULL DEFAULT '24h',
  request_time_utc TEXT NOT NULL,
  request_time_local TEXT,
  payload_hash TEXT NOT NULL,
  location_id TEXT,
  location_name TEXT,
  location_country TEXT,
  location_path TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  timezone_offset TEXT,
  fx_time_raw TEXT NOT NULL,
  fx_time_utc TEXT NOT NULL,
  fx_time_local TEXT NOT NULL,
  temp_c REAL,
  rh_pct REAL,
  weather_code TEXT,
  weather_text TEXT,
  wind_dir TEXT,
  wind_speed_kmh REAL,
  wind_speed_mps REAL,
  payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_key, forecast_hours, payload_hash, fx_time_utc)
);

CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_city_fx
  ON seniverse_hourly_forecasts(city_key, fx_time_utc DESC);

CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_city_request
  ON seniverse_hourly_forecasts(city_key, request_time_utc DESC);

CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_city_hash
  ON seniverse_hourly_forecasts(city_key, forecast_hours, payload_hash);

CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_source_request
  ON seniverse_hourly_forecasts(source, request_time_utc DESC);

SQL
