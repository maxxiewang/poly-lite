#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

CREATE TABLE IF NOT EXISTS weather_city_daily_remarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id INTEGER,
  city_key TEXT,
  target_local_date TEXT NOT NULL,
  remark TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_key, target_local_date),
  FOREIGN KEY (city_id) REFERENCES weather_cities(id)
);

SQL

HAS_CITY_KEY="$(sqlite3 "$DB_PATH" "PRAGMA table_info(weather_city_daily_remarks);" | awk -F'|' '$2 == "city_key" { print 1 }')"
CITY_ID_NOTNULL="$(sqlite3 "$DB_PATH" "PRAGMA table_info(weather_city_daily_remarks);" | awk -F'|' '$2 == "city_id" { print $4 }')"

if [[ "${HAS_CITY_KEY:-0}" != "1" || "${CITY_ID_NOTNULL:-0}" == "1" ]]; then
  LEGACY_CITY_KEY_EXPR="NULL"
  if [[ "${HAS_CITY_KEY:-0}" == "1" ]]; then
    LEGACY_CITY_KEY_EXPR="legacy.city_key"
  fi

  sqlite3 "$DB_PATH" <<SQL
.echo on
.timer on

DROP TABLE IF EXISTS weather_city_daily_remarks_migration_backup;
ALTER TABLE weather_city_daily_remarks RENAME TO weather_city_daily_remarks_migration_backup;

CREATE TABLE weather_city_daily_remarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id INTEGER,
  city_key TEXT,
  target_local_date TEXT NOT NULL,
  remark TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_key, target_local_date),
  FOREIGN KEY (city_id) REFERENCES weather_cities(id)
);

INSERT OR REPLACE INTO weather_city_daily_remarks (
  id,
  city_id,
  city_key,
  target_local_date,
  remark,
  source,
  created_at,
  updated_at
)
SELECT
  legacy.id,
  legacy.city_id,
  UPPER(COALESCE(${LEGACY_CITY_KEY_EXPR}, city.airport_code)),
  legacy.target_local_date,
  legacy.remark,
  legacy.source,
  legacy.created_at,
  legacy.updated_at
FROM weather_city_daily_remarks_migration_backup legacy
LEFT JOIN weather_cities city
  ON city.id = legacy.city_id
WHERE COALESCE(${LEGACY_CITY_KEY_EXPR}, city.airport_code) IS NOT NULL;

DROP TABLE weather_city_daily_remarks_migration_backup;
SQL
fi

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

CREATE UNIQUE INDEX IF NOT EXISTS idx_weather_city_daily_remarks_city_key_date
  ON weather_city_daily_remarks(city_key, target_local_date);

CREATE INDEX IF NOT EXISTS idx_weather_city_daily_remarks_date
  ON weather_city_daily_remarks(target_local_date, city_key);

SQL
