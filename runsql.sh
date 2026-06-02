#!/bin/bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
CREATE TABLE IF NOT EXISTS weather_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_key TEXT NOT NULL,
  station_group TEXT NOT NULL DEFAULT 'primary',
  source TEXT NOT NULL,
  source_station_id TEXT,
  source_station_name TEXT,
  geovis_area_code TEXT,
  geovis_location_key TEXT,
  geovis_location_type TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  source_time_raw TEXT,
  observed_at_utc TEXT NOT NULL DEFAULT '',
  observed_at_local TEXT NOT NULL DEFAULT '',
  temp_c REAL,
  dewpoint_c REAL,
  spread_c REAL,
  real_temp_c REAL,
  rh_pct REAL,
  wind_desc TEXT,
  wind_speed_desc TEXT,
  wind_dir_deg REAL,
  wind_speed_mps REAL,
  wind_gust_mps REAL,
  cloud_cover_pct REAL,
  cloud_code INTEGER,
  radiation_wm2 REAL,
  precip_1h_mm REAL,
  precip_3h_mm REAL,
  precip_6h_mm REAL,
  precip_12h_mm REAL,
  precip_24h_mm REAL,
  visibility_m REAL,
  pressure_hpa REAL,
  pressure_3h_change_hpa REAL,
  pressure_24h_change_hpa REAL,
  temp_1h_max_c REAL,
  temp_1h_max_time_local TEXT,
  temp_24h_change_c REAL,
  uv_level REAL,
  weather_code TEXT,
  weather_text TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
SQL

has_column() {
  local table="$1"
  local column="$2"
  sqlite3 "$DB_PATH" "SELECT COUNT(*) FROM pragma_table_info('$table') WHERE name = '$column';"
}

add_column_if_missing() {
  local table="$1"
  local column="$2"
  local definition="$3"
  if [ "$(has_column "$table" "$column")" = "0" ]; then
    sqlite3 "$DB_PATH" "ALTER TABLE $table ADD COLUMN $column $definition;"
    echo "added $table.$column"
  fi
}

add_column_if_missing weather_observations station_group "TEXT NOT NULL DEFAULT 'primary'"
add_column_if_missing weather_observations source_station_id "TEXT"
add_column_if_missing weather_observations source_station_name "TEXT"
add_column_if_missing weather_observations geovis_area_code "TEXT"
add_column_if_missing weather_observations geovis_location_key "TEXT"
add_column_if_missing weather_observations geovis_location_type "TEXT"
add_column_if_missing weather_observations timezone "TEXT NOT NULL DEFAULT 'UTC'"
add_column_if_missing weather_observations source_time_raw "TEXT"
add_column_if_missing weather_observations observed_at_utc "TEXT NOT NULL DEFAULT ''"
add_column_if_missing weather_observations observed_at_local "TEXT NOT NULL DEFAULT ''"
add_column_if_missing weather_observations dewpoint_c "REAL"
add_column_if_missing weather_observations spread_c "REAL"
add_column_if_missing weather_observations real_temp_c "REAL"
add_column_if_missing weather_observations wind_desc "TEXT"
add_column_if_missing weather_observations wind_speed_desc "TEXT"
add_column_if_missing weather_observations wind_dir_deg "REAL"
add_column_if_missing weather_observations wind_speed_mps "REAL"
add_column_if_missing weather_observations wind_gust_mps "REAL"
add_column_if_missing weather_observations cloud_cover_pct "REAL"
add_column_if_missing weather_observations cloud_code "INTEGER"
add_column_if_missing weather_observations radiation_wm2 "REAL"
add_column_if_missing weather_observations precip_1h_mm "REAL"
add_column_if_missing weather_observations precip_3h_mm "REAL"
add_column_if_missing weather_observations precip_6h_mm "REAL"
add_column_if_missing weather_observations precip_12h_mm "REAL"
add_column_if_missing weather_observations precip_24h_mm "REAL"
add_column_if_missing weather_observations visibility_m "REAL"
add_column_if_missing weather_observations pressure_3h_change_hpa "REAL"
add_column_if_missing weather_observations pressure_24h_change_hpa "REAL"
add_column_if_missing weather_observations temp_1h_max_c "REAL"
add_column_if_missing weather_observations temp_1h_max_time_local "TEXT"
add_column_if_missing weather_observations temp_24h_change_c "REAL"
add_column_if_missing weather_observations uv_level "REAL"

sqlite3 "$DB_PATH" <<'SQL'
CREATE INDEX IF NOT EXISTS idx_weather_observations_city_time
  ON weather_observations(city_key, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_weather_observations_city_group_time
  ON weather_observations(city_key, station_group, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_weather_observations_source_time
  ON weather_observations(source, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_weather_observations_area_time
  ON weather_observations(geovis_area_code, observed_at_utc DESC);
SQL

sqlite3 -header -column "$DB_PATH" "PRAGMA table_info(weather_observations);"
