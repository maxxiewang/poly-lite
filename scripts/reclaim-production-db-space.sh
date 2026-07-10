#!/usr/bin/env bash
set -euo pipefail

# SQLite disk-space recovery runbook.
#
# Why this exists:
#   DELETE/DROP releases pages inside SQLite but does not reduce the .db file.
#   This script rebuilds a compact database with VACUUM INTO, verifies it, and
#   keeps the old database as a rollback file until the replacement is proven.
#
# Successful production workflow (2026-07-10):
#   1. Clear non-database logs/caches to create temporary free space.
#   2. Stop PM2 services that write to this database.
#   3. VACUUM INTO a compact sibling file.
#   4. Validate the compact file with integrity_check.
#   5. Replace the active database but retain *.before-vacuum for rollback.
#   6. Start and verify services, then run PURGE_BACKUP=YES to release space.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB_FILE="${DB_PATH:-$ROOT_DIR/poly_data.db}"
CONFIRM="${CONFIRM:-NO}"
SERVICE_STOPPED="${SERVICE_STOPPED:-NO}"
PURGE_BACKUP="${PURGE_BACKUP:-NO}"
SAFETY_BYTES="${SAFETY_BYTES:-536870912}" # 512 MiB beyond estimated compact DB size.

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

sql_string() {
  printf "%s" "$1" | sed "s/'/''/g"
}

DB_DIR="$(dirname "$DB_FILE")"
DB_NAME="$(basename "$DB_FILE")"
COMPACT_DB="$DB_DIR/${DB_NAME%.db}.compact.db"
BACKUP_DB="$DB_DIR/${DB_NAME%.db}.before-vacuum.db"

PAGE_SIZE="$(sqlite3 -noheader "$DB_FILE" "PRAGMA page_size;")"
PAGE_COUNT="$(sqlite3 -noheader "$DB_FILE" "PRAGMA page_count;")"
FREELIST_COUNT="$(sqlite3 -noheader "$DB_FILE" "PRAGMA freelist_count;")"
if [[ ! "$PAGE_SIZE" =~ ^[0-9]+$ || ! "$PAGE_COUNT" =~ ^[0-9]+$ || ! "$FREELIST_COUNT" =~ ^[0-9]+$ ]]; then
  echo "ERROR: unable to read SQLite page statistics"
  exit 2
fi

DB_BYTES="$(wc -c < "$DB_FILE" | tr -d ' ')"
LIVE_BYTES=$(( (PAGE_COUNT - FREELIST_COUNT) * PAGE_SIZE ))
# A compact file needs table/index rebuild overhead. Keep a conservative margin.
ESTIMATED_COMPACT_BYTES=$(( LIVE_BYTES * 115 / 100 + 134217728 ))
REQUIRED_FREE_BYTES=$(( ESTIMATED_COMPACT_BYTES + SAFETY_BYTES ))
FREE_BYTES="$(df -Pk "$DB_DIR" | awk 'NR==2 {print $4 * 1024}')"

print_preflight() {
  echo "===== SQLite disk reclaim preflight ====="
  date -u +"%Y-%m-%dT%H:%M:%SZ"
  echo -e "db_file\t$DB_FILE"
  echo -e "current_size\t$(bytes_human "$DB_BYTES")\t$DB_BYTES"
  echo -e "live_pages_estimate\t$(bytes_human "$LIVE_BYTES")\t$LIVE_BYTES"
  echo -e "reclaimable_pages_estimate\t$(bytes_human "$(( FREELIST_COUNT * PAGE_SIZE ))")\t$(( FREELIST_COUNT * PAGE_SIZE ))"
  echo -e "estimated_compact_size\t$(bytes_human "$ESTIMATED_COMPACT_BYTES")\t$ESTIMATED_COMPACT_BYTES"
  echo -e "free_space\t$(bytes_human "$FREE_BYTES")\t$FREE_BYTES"
  echo -e "required_free_space\t$(bytes_human "$REQUIRED_FREE_BYTES")\t$REQUIRED_FREE_BYTES"
  echo -e "compact_target\t$COMPACT_DB"
  echo -e "rollback_backup\t$BACKUP_DB"
  echo
}

purge_backup() {
  if [[ ! -f "$BACKUP_DB" ]]; then
    echo "ERROR: rollback backup not found: $BACKUP_DB"
    exit 2
  fi
  if [[ "$CONFIRM" != "YES" ]]; then
    echo "DRY RUN ONLY. To permanently remove the verified rollback database:"
    echo "  CONFIRM=YES PURGE_BACKUP=YES bash scripts/reclaim-production-db-space.sh"
    exit 0
  fi

  rm -f -- "$BACKUP_DB" "${BACKUP_DB}-wal" "${BACKUP_DB}-shm"
  echo "removed_rollback_backup $BACKUP_DB"
  df -h "$DB_DIR"
}

print_preflight

if [[ "$PURGE_BACKUP" == "YES" ]]; then
  purge_backup
  exit 0
fi

cat <<MSG
This operation does not delete the active database before verification.

Requirements:
- PM2/database-writing services must be stopped first.
- The compact database is created beside the original database.
- Current free space must exceed the conservative estimate above.

Run the system cache cleanup first if needed:
  CONFIRM=YES bash scripts/cleanup-production-system-disk.sh

To execute compaction and switch to the verified compact database:
  CONFIRM=YES SERVICE_STOPPED=YES bash scripts/reclaim-production-db-space.sh

After starting the services and confirming they work, release the old file:
  CONFIRM=YES PURGE_BACKUP=YES bash scripts/reclaim-production-db-space.sh
MSG

if [[ "$CONFIRM" != "YES" || "$SERVICE_STOPPED" != "YES" ]]; then
  echo
  echo "DRY RUN ONLY. CONFIRM=YES and SERVICE_STOPPED=YES are both required."
  exit 0
fi

if (( FREE_BYTES < REQUIRED_FREE_BYTES )); then
  echo "ERROR: insufficient temporary disk space for a safe same-disk compaction."
  echo "Free more cache/log space or use another disk, then rerun this script."
  exit 3
fi

if [[ -e "$COMPACT_DB" ]]; then
  echo "ERROR: compact target already exists: $COMPACT_DB"
  echo "Inspect it before deleting it; this script will not overwrite it."
  exit 3
fi

if [[ -e "$BACKUP_DB" ]]; then
  echo "ERROR: rollback backup already exists: $BACKUP_DB"
  echo "Verify the running service, then purge it with PURGE_BACKUP=YES before another run."
  exit 3
fi

echo "checkpointing_wal"
sqlite3 "$DB_FILE" "PRAGMA wal_checkpoint(TRUNCATE);"
if [[ -s "${DB_FILE}-wal" ]]; then
  echo "ERROR: WAL still has data after checkpoint; confirm all writers are stopped."
  exit 4
fi

echo "creating_compact_database"
sqlite3 "$DB_FILE" "VACUUM INTO '$(sql_string "$COMPACT_DB")';"

INTEGRITY="$(sqlite3 "$COMPACT_DB" "PRAGMA integrity_check;" | tail -n 1)"
if [[ "$INTEGRITY" != "ok" ]]; then
  echo "ERROR: compact database integrity check failed: $INTEGRITY"
  echo "Original database remains unchanged: $DB_FILE"
  exit 5
fi

echo "verified_compact_database $(du -h "$COMPACT_DB" | awk '{print $1}')"

# The WAL was checkpointed while every writer was stopped, so these sidecars are stale.
rm -f -- "${DB_FILE}-wal" "${DB_FILE}-shm"
mv -- "$DB_FILE" "$BACKUP_DB"
mv -- "$COMPACT_DB" "$DB_FILE"

echo "replacement_complete"
echo "active_database $DB_FILE"
echo "rollback_database $BACKUP_DB"
echo
echo "Start and verify PM2 now. The old database is intentionally retained for rollback."
echo "After verification, release its disk space with:"
echo "  CONFIRM=YES PURGE_BACKUP=YES bash scripts/reclaim-production-db-space.sh"
