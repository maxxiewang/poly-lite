#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB_FILE="${DB_PATH:-$ROOT_DIR/poly_data.db}"
CONFIRM="${CONFIRM:-NO}"
BATCH_SIZE="${BATCH_SIZE:-5000}"
SLEEP_SECONDS="${SLEEP_SECONDS:-0}"

if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "ERROR: sqlite3 CLI not found"
  exit 2
fi

if [[ ! -f "$DB_FILE" ]]; then
  echo "ERROR: DB file not found: $DB_FILE"
  exit 2
fi

bytes_human() {
  awk -v bytes="$1" 'BEGIN {
    split("B KB MB GB", u, " ");
    v = bytes + 0; i = 1;
    while (v >= 1024 && i < 4) { v /= 1024; i++ }
    if (i == 1) printf "%.0f %s", v, u[i]; else printf "%.1f %s", v, u[i]
  }'
}

table_exists() {
  local table="$1"
  local table_lit="${table//\'/\'\'}"
  [[ "$(sqlite3 "$DB_FILE" "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='$table_lit';")" == "1" ]]
}

count_table() {
  local table="$1"
  if table_exists "$table"; then
    sqlite3 "$DB_FILE" "SELECT COUNT(*) FROM \"$table\";" 2>/dev/null || echo "count_failed"
  else
    echo "missing"
  fi
}

print_state() {
  local title="$1"
  local db_size wal_size free_bytes
  db_size="$(wc -c < "$DB_FILE" | tr -d ' ')"
  wal_size=0
  [[ -e "${DB_FILE}-wal" ]] && wal_size="$(wc -c < "${DB_FILE}-wal" | tr -d ' ')"
  free_bytes="$(df -k / | awk 'NR==2 {print $4 * 1024}')"
  echo "===== $title ====="
  date -u +"%Y-%m-%dT%H:%M:%SZ"
  echo -e "db_size\t$(bytes_human "$db_size")\t$db_size"
  echo -e "wal_size\t$(bytes_human "$wal_size")\t$wal_size"
  echo -e "root_free\t$(bytes_human "$free_bytes")\t$free_bytes"
  echo -e "clob_capture_raw_events\t$(count_table clob_capture_raw_events)"
  echo -e "flash_trade_capture_events\t$(count_table flash_trade_capture_events)"
  echo -e "flash_trade_capture_sessions\t$(count_table flash_trade_capture_sessions)"
  echo -e "amsc_runway_points\t$(count_table amsc_runway_points)"
  echo -e "qweather_hourly_forecasts\t$(count_table qweather_hourly_forecasts)"
  echo
}

delete_batch() {
  local table="$1"
  sqlite3 -batch -noheader "$DB_FILE" <<SQL
.bail on
PRAGMA busy_timeout = 10000;
PRAGMA foreign_keys = OFF;
PRAGMA journal_size_limit = 1048576;
BEGIN IMMEDIATE;
DELETE FROM "$table"
WHERE rowid IN (
  SELECT rowid FROM "$table" LIMIT $BATCH_SIZE
);
SELECT changes();
COMMIT;
PRAGMA wal_checkpoint(TRUNCATE);
SQL
}

clear_table_incremental() {
  local table="$1"
  if ! table_exists "$table"; then
    echo "skip_missing_table $table"
    return
  fi

  echo "===== clearing $table batch_size=$BATCH_SIZE ====="
  local total_deleted=0
  local batch_deleted=0
  local round=0
  while true; do
    round=$((round + 1))
    batch_deleted="$(delete_batch "$table" | awk 'NF && $1 ~ /^[0-9]+$/ { value=$1 } END { print value + 0 }')"
    total_deleted=$((total_deleted + batch_deleted))
    echo "table=$table round=$round deleted=$batch_deleted total_deleted=$total_deleted remaining=$(count_table "$table")"
    if [[ "$batch_deleted" -eq 0 ]]; then
      break
    fi
    if [[ "$SLEEP_SECONDS" != "0" ]]; then
      sleep "$SLEEP_SECONDS"
    fi
  done
}

drop_empty_table() {
  local table="$1"
  if ! table_exists "$table"; then
    echo "drop_skip_missing $table"
    return
  fi
  local rows
  rows="$(count_table "$table")"
  if [[ "$rows" != "0" ]]; then
    echo "drop_skip_not_empty $table rows=$rows"
    return
  fi
  sqlite3 "$DB_FILE" <<SQL
.bail on
PRAGMA busy_timeout = 10000;
PRAGMA foreign_keys = OFF;
DROP TABLE "$table";
PRAGMA wal_checkpoint(TRUNCATE);
SQL
  echo "dropped_empty_table $table"
}

print_state "before"

cat <<MSG
Incremental destructive cleanup plan:
- Batch delete clob_capture_raw_events, then DROP it after empty.
- Batch delete flash_trade_capture_events.
- Batch delete flash_trade_capture_sessions.
- Batch delete amsc_runway_points.
- Batch delete qweather_hourly_forecasts.

Batch size: $BATCH_SIZE rows.
This avoids one huge WAL write, but it can take time.
SQLite file size still will not shrink until VACUUM/VACUUM INTO.
MSG

if [[ "$CONFIRM" != "YES" ]]; then
  echo
  echo "DRY RUN ONLY. To execute:"
  echo "  CONFIRM=YES BATCH_SIZE=$BATCH_SIZE DB_PATH=\"$DB_FILE\" bash scripts/cleanup-production-db-bloat-incremental.sh"
  exit 0
fi

clear_table_incremental clob_capture_raw_events
drop_empty_table clob_capture_raw_events
clear_table_incremental flash_trade_capture_events
clear_table_incremental flash_trade_capture_sessions
clear_table_incremental amsc_runway_points
clear_table_incremental qweather_hourly_forecasts

sqlite3 "$DB_FILE" "PRAGMA optimize;" || true
print_state "after_incremental_delete"

cat <<'MSG'
Incremental cleanup finished.
If db_size is still large, this is expected. The deleted pages are reusable inside SQLite.
To release OS disk space, run VACUUM INTO on a disk/path with enough free space, then replace the DB while the app is stopped.
MSG
