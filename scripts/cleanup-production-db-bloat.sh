#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB_FILE="${DB_PATH:-$ROOT_DIR/poly_data.db}"
CONFIRM="${CONFIRM:-NO}"

if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "ERROR: sqlite3 CLI not found"
  exit 2
fi

if [[ ! -f "$DB_FILE" ]]; then
  echo "ERROR: DB file not found: $DB_FILE"
  exit 2
fi

table_exists_sql() {
  local table="$1"
  sqlite3 "$DB_FILE" "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='${table//\'/\'\'}';"
}

count_table() {
  local table="$1"
  if [[ "$(table_exists_sql "$table")" == "1" ]]; then
    sqlite3 "$DB_FILE" "SELECT COUNT(*) FROM \"$table\";" 2>/dev/null || echo "count_failed"
  else
    echo "missing"
  fi
}

bytes_human() {
  awk -v bytes="$1" 'BEGIN {
    split("B KB MB GB", u, " ");
    v = bytes + 0; i = 1;
    while (v >= 1024 && i < 4) { v /= 1024; i++ }
    if (i == 1) printf "%.0f %s", v, u[i]; else printf "%.1f %s", v, u[i]
  }'
}

db_bytes() {
  wc -c < "$DB_FILE" | tr -d ' '
}

print_state() {
  local title="$1"
  local size_bytes
  size_bytes="$(db_bytes)"
  echo "===== $title ====="
  date -u +"%Y-%m-%dT%H:%M:%SZ"
  echo -e "db_file\t$DB_FILE"
  echo -e "db_size\t$(bytes_human "$size_bytes")\t$size_bytes"
  [[ -e "${DB_FILE}-wal" ]] && ls -lh "${DB_FILE}-wal" || true
  echo -e "clob_capture_raw_events\t$(count_table clob_capture_raw_events)"
  echo -e "flash_trade_capture_events\t$(count_table flash_trade_capture_events)"
  echo -e "flash_trade_capture_sessions\t$(count_table flash_trade_capture_sessions)"
  echo -e "amsc_runway_points\t$(count_table amsc_runway_points)"
  echo -e "qweather_hourly_forecasts\t$(count_table qweather_hourly_forecasts)"
  echo -e "scheduler_logs\t$(count_table scheduler_logs)"
  echo
}

print_state "before"

cat <<'MSG'
Planned destructive cleanup:
- DROP TABLE clob_capture_raw_events
- DELETE all rows from flash_trade_capture_events
- DELETE all rows from flash_trade_capture_sessions
- DELETE all rows from amsc_runway_points
- DELETE all rows from qweather_hourly_forecasts

This script keeps business table schemas for amsc/qweather, but clears their data.
SQLite database file size will NOT shrink until you run VACUUM or VACUUM INTO.
MSG

if [[ "$CONFIRM" != "YES" ]]; then
  echo
  echo "DRY RUN ONLY. To execute:"
  echo "  CONFIRM=YES DB_PATH=\"$DB_FILE\" bash scripts/cleanup-production-db-bloat.sh"
  exit 0
fi

sqlite3 "$DB_FILE" <<'SQL'
.bail on
PRAGMA busy_timeout = 10000;
PRAGMA foreign_keys = OFF;
BEGIN IMMEDIATE;
DROP TABLE IF EXISTS clob_capture_raw_events;
DELETE FROM flash_trade_capture_events;
DELETE FROM flash_trade_capture_sessions;
DELETE FROM amsc_runway_points;
DELETE FROM qweather_hourly_forecasts;
COMMIT;
PRAGMA optimize;
SQL

print_state "after_delete"

cat <<'MSG'
Cleanup finished.

Important:
- If db_size is still large, that is expected for SQLite.
- Deleted pages are now reusable inside SQLite, but OS disk space is not released.
- To actually shrink the file, run VACUUM INTO on a path with enough free space, then stop the app and replace the DB.

Example when an extra disk/path has enough space:
  sqlite3 "$DB_PATH" "VACUUM INTO '/mnt/big/poly_data_compacted.db';"
MSG
