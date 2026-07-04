#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

# 生产执行：
# DB_PATH=/var/www/next-app/poly-lite/poly_data.db ./runsql.sh

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

UPDATE weather_cities
SET is_active = 0,
    updated_at = datetime('now')
WHERE UPPER(airport_code) = 'KATL';

.headers on
.mode column
SELECT id, name_en, name_cn, airport_code, timezone, is_active, sort_order
FROM weather_cities
WHERE UPPER(airport_code) = 'KATL';
SQL
