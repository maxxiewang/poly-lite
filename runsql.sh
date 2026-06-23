#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

UPDATE weather_cities
SET is_active = 1
WHERE UPPER(airport_code) = 'ZGSZ';

SQL
