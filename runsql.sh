#!/bin/bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
CREATE INDEX IF NOT EXISTS idx_qweather_hourly_city_update
  ON qweather_hourly_forecasts(city_key, update_time_utc DESC);
SQL
