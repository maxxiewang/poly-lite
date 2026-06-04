#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"
FORCE="${FORCE:-0}"
DRY_RUN="${DRY_RUN:-0}"

CLEAN_TABLES=(
  scheduler_logs
  sync_logs
  llm_logs
  leaderboard_snapshots
  official_leaderboard
  event_positions
  user_positions
  smart_money_positions
  user_market_stats
  events
  event_info
  user_profiles
  user_sports_profiles
  user_weather_profiles
)

die() {
  echo "ERROR: $*" >&2
  exit 1
}

sql_quote() {
  printf "'%s'" "${1//\'/\'\'}"
}

sql_ident() {
  printf '"%s"' "${1//\"/\"\"}"
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "missing command: $1"
}

require_cmd sqlite3

[[ -f "$DB_PATH" ]] || die "database not found: $DB_PATH"

DB_DIR="$(cd "$(dirname "$DB_PATH")" && pwd)"
DB_FILE="$(basename "$DB_PATH")"
DB_ABS="$DB_DIR/$DB_FILE"
TS="$(date +%Y%m%d_%H%M%S)"
NEW_DB="$DB_DIR/.${DB_FILE}.clean.$$"
SCHEMA_TABLES="$DB_DIR/.${DB_FILE}.tables.$$"
SCHEMA_SECONDARY="$DB_DIR/.${DB_FILE}.secondary.$$"
COPY_SQL="$DB_DIR/.${DB_FILE}.copy.$$"
BACKUP_DB="${BACKUP_DB:-$DB_ABS.bak.$TS}"

cleanup_tmp() {
  rm -f "$NEW_DB" "$SCHEMA_TABLES" "$SCHEMA_SECONDARY" "$COPY_SQL"
}
trap cleanup_tmp EXIT

target_values=""
for table in "${CLEAN_TABLES[@]}"; do
  if [[ -n "$target_values" ]]; then
    target_values+=","
  fi
  target_values+="($(sql_quote "$table"))"
done

echo "Database: $DB_ABS"
echo "Strategy: rebuild database and copy only tables that should be kept"
echo

echo "Tables to clean if present:"
for table in "${CLEAN_TABLES[@]}"; do
  exists="$(sqlite3 "$DB_ABS" "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=$(sql_quote "$table");")"
  if [[ "$exists" == "1" ]]; then
    rows="$(sqlite3 "$DB_ABS" "SELECT COUNT(*) FROM $(sql_ident "$table");")"
    printf '  %-28s %s rows\n' "$table" "$rows"
  else
    printf '  %-28s missing\n' "$table"
  fi
done
echo

KEEP_TABLES=()
while IFS= read -r table; do
  [[ -n "$table" ]] && KEEP_TABLES+=("$table")
done < <(
  sqlite3 "$DB_ABS" "
    WITH target(name) AS (VALUES $target_values)
    SELECT name
    FROM sqlite_master
    WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%'
      AND name NOT IN (SELECT name FROM target)
    ORDER BY name;
  "
)

echo "Tables to keep and copy:"
for table in "${KEEP_TABLES[@]}"; do
  rows="$(sqlite3 "$DB_ABS" "SELECT COUNT(*) FROM $(sql_ident "$table");")"
  printf '  %-28s %s rows\n' "$table" "$rows"
done
echo

if [[ "$DRY_RUN" == "1" ]]; then
  echo "DRY_RUN=1, no changes made."
  exit 0
fi

if [[ -e "$BACKUP_DB" && "$FORCE" != "1" ]]; then
  die "backup already exists: $BACKUP_DB (set FORCE=1 to overwrite)"
fi

if command -v lsof >/dev/null 2>&1 && lsof "$DB_ABS" >/dev/null 2>&1 && [[ "$FORCE" != "1" ]]; then
  die "database is currently open by another process. Stop the app/scheduler first, or rerun with FORCE=1 if you know it is safe."
fi

if [[ -e "$DB_ABS-wal" || -e "$DB_ABS-shm" ]]; then
  echo "Checkpointing WAL before rebuild..."
  sqlite3 "$DB_ABS" "PRAGMA busy_timeout=10000; PRAGMA wal_checkpoint(TRUNCATE);"
fi

user_version="$(sqlite3 "$DB_ABS" "PRAGMA user_version;")"
application_id="$(sqlite3 "$DB_ABS" "PRAGMA application_id;")"

: > "$SCHEMA_TABLES"
: > "$SCHEMA_SECONDARY"
: > "$COPY_SQL"

for table in "${KEEP_TABLES[@]}"; do
  sqlite3 "$DB_ABS" "
    SELECT sql || ';'
    FROM sqlite_master
    WHERE type = 'table'
      AND name = $(sql_quote "$table")
      AND sql IS NOT NULL;
  " >> "$SCHEMA_TABLES"
  echo >> "$SCHEMA_TABLES"

  sqlite3 "$DB_ABS" "
    SELECT sql || ';'
    FROM sqlite_master
    WHERE type IN ('index', 'trigger')
      AND tbl_name = $(sql_quote "$table")
      AND sql IS NOT NULL
    ORDER BY type, name;
  " >> "$SCHEMA_SECONDARY"
  echo >> "$SCHEMA_SECONDARY"

  printf 'INSERT INTO main.%s SELECT * FROM old.%s;\n' "$(sql_ident "$table")" "$(sql_ident "$table")" >> "$COPY_SQL"
done

sqlite3 "$DB_ABS" "
  WITH target(name) AS (VALUES $target_values)
  SELECT sql || ';'
  FROM sqlite_master
  WHERE type = 'view'
    AND name NOT IN (SELECT name FROM target)
    AND sql IS NOT NULL
  ORDER BY name;
" >> "$SCHEMA_SECONDARY"

echo "Building clean database: $NEW_DB"
sqlite3 "$NEW_DB" >/dev/null <<SQL
.bail on
PRAGMA foreign_keys = OFF;
PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;
.read $SCHEMA_TABLES
ATTACH DATABASE $(sql_quote "$DB_ABS") AS old;
BEGIN IMMEDIATE;
.read $COPY_SQL
COMMIT;
DETACH DATABASE old;
.read $SCHEMA_SECONDARY
PRAGMA user_version = $user_version;
PRAGMA application_id = $application_id;
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
SQL

integrity="$(sqlite3 "$NEW_DB" "PRAGMA integrity_check;")"
[[ "$integrity" == "ok" ]] || die "new database failed integrity_check: $integrity"

echo "Replacing database atomically..."
mv -f "$DB_ABS" "$BACKUP_DB"
if [[ -e "$DB_ABS-wal" ]]; then
  mv -f "$DB_ABS-wal" "$BACKUP_DB-wal"
fi
if [[ -e "$DB_ABS-shm" ]]; then
  mv -f "$DB_ABS-shm" "$BACKUP_DB-shm"
fi
mv -f "$NEW_DB" "$DB_ABS"

sqlite3 "$DB_ABS" "PRAGMA wal_checkpoint(TRUNCATE);" >/dev/null

echo
echo "Done."
echo "New database: $DB_ABS"
echo "Backup:       $BACKUP_DB"
echo
echo "If everything looks good, remove the backup to release disk space:"
echo "  rm $(printf '%q' "$BACKUP_DB" 2>/dev/null || printf '%s' "$BACKUP_DB")"
