#!/bin/bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

add_column_if_missing() {
  local table="$1"
  local column="$2"
  local definition="$3"

  if sqlite3 "$DB_PATH" "PRAGMA table_info($table);" | awk -F'|' '{print $2}' | grep -qx "$column"; then
    echo "skip: $table.$column exists"
  else
    echo "alter: add $table.$column"
    sqlite3 "$DB_PATH" "ALTER TABLE $table ADD COLUMN $column $definition;"
  fi
}

add_column_if_missing weather_collection_tasks config_json "TEXT"

add_column_if_missing weather_observations source_time_raw "TEXT"
add_column_if_missing weather_observations observed_at_utc "TEXT"
add_column_if_missing weather_observations observed_at_local "TEXT"
add_column_if_missing weather_observations wind_dir_deg "REAL"
add_column_if_missing weather_observations wind_speed_kmh "REAL"
add_column_if_missing weather_observations visibility_m "REAL"
add_column_if_missing weather_observations sea_level_pressure_hpa "REAL"

sqlite3 -header -column "$DB_PATH" <<'SQL'
CREATE INDEX IF NOT EXISTS idx_weather_observations_city_source_observed
  ON weather_observations(city_key, source, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_weather_observations_city_observed_local
  ON weather_observations(city_key, observed_at_local DESC);

INSERT INTO weather_collection_tasks (
  city_key,
  city_name,
  collector_key,
  enabled,
  interval_minutes,
  note,
  config_json,
  updated_at
)
VALUES (
  'LTAC',
  'Ankara',
  'mgm_current',
  1,
  5,
  'MGM current weather for Esenboga Airport',
  '{"city":"Ankara","district":"Esenboğa Havalimanı","timezone":"Europe/Istanbul","airportCode":"LTAC"}',
  datetime('now')
)
ON CONFLICT(city_key) DO UPDATE SET
  city_name = excluded.city_name,
  collector_key = excluded.collector_key,
  enabled = excluded.enabled,
  interval_minutes = excluded.interval_minutes,
  note = excluded.note,
  config_json = excluded.config_json,
  updated_at = datetime('now');

INSERT INTO weather_collection_tasks (
  city_key,
  city_name,
  collector_key,
  enabled,
  interval_minutes,
  note,
  config_json,
  updated_at
)
VALUES (
  'LTFM',
  'Istanbul',
  'mgm_current',
  1,
  5,
  'MGM current weather for Istanbul Airport',
  '{"city":"İstanbul","district":"İstanbul Havalimanı","timezone":"Europe/Istanbul","airportCode":"LTFM"}',
  datetime('now')
)
ON CONFLICT(city_key) DO UPDATE SET
  city_name = excluded.city_name,
  collector_key = excluded.collector_key,
  enabled = excluded.enabled,
  interval_minutes = excluded.interval_minutes,
  note = excluded.note,
  config_json = excluded.config_json,
  updated_at = datetime('now');

SELECT city_key, city_name, collector_key, enabled, interval_minutes, config_json
FROM weather_collection_tasks
WHERE collector_key = 'mgm_current'
ORDER BY city_key;
SQL
