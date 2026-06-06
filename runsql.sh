#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

CREATE TABLE IF NOT EXISTS amsc_runway_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_key TEXT NOT NULL,
  amsc_city_code TEXT NOT NULL,
  city_name TEXT,
  source TEXT NOT NULL DEFAULT 'amsc_runway',
  observation_id TEXT NOT NULL,
  observed_at_utc TEXT NOT NULL,
  observed_at_local TEXT,
  collected_at_local TEXT,
  runway_count INTEGER,
  metar_report TEXT,
  request_id TEXT,
  server_time_raw TEXT,
  server_time_utc TEXT,
  entitlement_code TEXT,
  token_expires_at TEXT,
  data_window_active INTEGER,
  data_window_timezone TEXT,
  data_window_start TEXT,
  data_window_end TEXT,
  payload_hash TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_key, observation_id)
);

CREATE INDEX IF NOT EXISTS idx_amsc_runway_obs_city_time
  ON amsc_runway_observations(city_key, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_amsc_runway_obs_city_observation
  ON amsc_runway_observations(city_key, observation_id);

CREATE INDEX IF NOT EXISTS idx_amsc_runway_obs_source_time
  ON amsc_runway_observations(source, observed_at_utc DESC);

CREATE TABLE IF NOT EXISTS amsc_runway_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observation_id TEXT NOT NULL,
  city_key TEXT NOT NULL,
  amsc_city_code TEXT NOT NULL,
  observed_at_utc TEXT NOT NULL,
  runway_no TEXT NOT NULL,
  runway_observed_at_utc TEXT,
  position TEXT NOT NULL,
  runway_end TEXT NOT NULL,
  mor TEXT,
  rvr TEXT,
  wind_2min_raw TEXT,
  wind_2min_dir_deg REAL,
  wind_2min_speed_mps REAL,
  wind_10min_raw TEXT,
  wind_10min_dir_deg REAL,
  wind_10min_speed_mps REAL,
  gust_raw TEXT,
  gust_dir_deg REAL,
  gust_speed_mps REAL,
  temperature_c REAL,
  dewpoint_c REAL,
  humidity_pct REAL,
  qnh_hpa REAL,
  qfe_hpa REAL,
  crosswind_raw TEXT,
  runway_component REAL,
  low_cloud TEXT,
  remark TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(observation_id, runway_no, position, runway_end)
);

CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_time
  ON amsc_runway_points(city_key, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_observation
  ON amsc_runway_points(observation_id);

CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_runway
  ON amsc_runway_points(city_key, runway_no, position, runway_end, observed_at_utc DESC);

SQL
