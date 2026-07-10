#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NEXT_DIR="${NEXT_DIR:-$ROOT_DIR/next}"

pick_db_path() {
  if [[ -n "${DB_PATH:-}" ]]; then
    printf '%s\n' "$DB_PATH"
    return
  fi

  local candidates=(
    "$ROOT_DIR/poly_data.db"
    "$ROOT_DIR/../poly_data.db"
    "/var/www/next-app/poly-lite/poly_data.db"
    "/var/www/next-app/poly-lite/poly_data/poly_data.db"
  )

  local candidate
  for candidate in "${candidates[@]}"; do
    if [[ -f "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return
    fi
  done

  printf '%s\n' "$ROOT_DIR/poly_data.db"
}

DB_FILE="$(pick_db_path)"
export DB_FILE NEXT_DIR ROOT_DIR

echo "===== disk ====="
date -u +"%Y-%m-%dT%H:%M:%SZ"
hostname || true
df -h /
echo

echo "===== top directories/files near app ====="
du -xhd1 "$ROOT_DIR" 2>/dev/null | sort -h | tail -30 || true
echo

echo "===== large files near app ====="
find "$ROOT_DIR" -xdev -type f -size +50M -printf '%s\t%p\n' 2>/dev/null | sort -nr | head -30 | awk '{ size=$1; $1=""; printf "%.1f MB\t%s\n", size/1024/1024, $0 }' || true
echo

echo "===== sqlite files ====="
for suffix in "" "-wal" "-shm"; do
  file="${DB_FILE}${suffix}"
  if [[ -e "$file" ]]; then
    ls -lh "$file"
  else
    echo "missing: $file"
  fi
done
echo

echo "===== database table stats ====="
node_error_file="$(mktemp)"
if node 2>"$node_error_file" <<'NODE'
const fs = require('fs')
const path = require('path')

const dbFile = process.env.DB_FILE
const nextDir = process.env.NEXT_DIR
const modulePath = path.join(nextDir, 'node_modules', 'better-sqlite3')
let Database
try {
  Database = require(modulePath)
} catch (error) {
  console.error(`Cannot load better-sqlite3 from ${modulePath}`)
  console.error(error && error.message ? error.message : error)
  process.exit(2)
}

if (!dbFile || !fs.existsSync(dbFile)) {
  console.error(`DB file not found: ${dbFile}`)
  process.exit(2)
}

const db = new Database(dbFile, { readonly: true, fileMustExist: true })
const fileSize = fs.statSync(dbFile).size
const walSize = fs.existsSync(`${dbFile}-wal`) ? fs.statSync(`${dbFile}-wal`).size : 0
const shmSize = fs.existsSync(`${dbFile}-shm`) ? fs.statSync(`${dbFile}-shm`).size : 0

function fmtBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`
}

const pageSize = db.pragma('page_size', { simple: true })
const pageCount = db.pragma('page_count', { simple: true })
const freelistCount = db.pragma('freelist_count', { simple: true })
const journalMode = db.pragma('journal_mode', { simple: true })

console.log(`db_file\t${dbFile}`)
console.log(`db_size\t${fmtBytes(fileSize)}\t${fileSize}`)
console.log(`wal_size\t${fmtBytes(walSize)}\t${walSize}`)
console.log(`shm_size\t${fmtBytes(shmSize)}\t${shmSize}`)
console.log(`page_size\t${pageSize}`)
console.log(`page_count\t${pageCount}`)
console.log(`freelist_count\t${freelistCount}\tapprox ${fmtBytes(Number(pageSize) * Number(freelistCount))}`)
console.log(`journal_mode\t${journalMode}`)
console.log('')

const tables = db.prepare(`
  SELECT name
  FROM sqlite_master
  WHERE type = 'table'
    AND name NOT LIKE 'sqlite_%'
  ORDER BY name
`).all().map((row) => row.name)

let dbstatByName = new Map()
try {
  const rows = db.prepare(`
    SELECT name, SUM(pgsize) AS bytes
    FROM dbstat
    GROUP BY name
  `).all()
  dbstatByName = new Map(rows.map((row) => [row.name, Number(row.bytes) || 0]))
} catch {
  console.log('dbstat_unavailable\ttrue')
}

const stats = []
for (const table of tables) {
  let rows = null
  try {
    rows = db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdent(table)}`).get().count
  } catch (error) {
    rows = `count_failed:${error.message}`
  }
  const tableBytes = dbstatByName.get(table) || 0
  const indexRows = []
  try {
    for (const index of db.prepare(`PRAGMA index_list(${quoteIdent(table)})`).all()) {
      const indexName = index.name
      indexRows.push({
        name: indexName,
        bytes: dbstatByName.get(indexName) || 0,
      })
    }
  } catch {
    // Ignore index introspection failures; row counts and table bytes are still useful.
  }
  const indexBytes = indexRows.reduce((sum, row) => sum + row.bytes, 0)
  stats.push({ table, rows, tableBytes, indexBytes, totalBytes: tableBytes + indexBytes, indexes: indexRows })
}

stats.sort((a, b) => b.totalBytes - a.totalBytes)

console.log('table\trows\ttable_size\tindex_size\ttotal_size')
for (const row of stats) {
  console.log(`${row.table}\t${row.rows}\t${fmtBytes(row.tableBytes)}\t${fmtBytes(row.indexBytes)}\t${fmtBytes(row.totalBytes)}`)
}

console.log('')
console.log('top_indexes')
const indexes = stats
  .flatMap((table) => table.indexes.map((index) => ({ table: table.table, name: index.name, bytes: index.bytes })))
  .sort((a, b) => b.bytes - a.bytes)
  .slice(0, 30)
for (const index of indexes) {
  console.log(`${index.table}\t${index.name}\t${fmtBytes(index.bytes)}`)
}

db.close()
NODE
then
  :
else
  echo "node_better_sqlite3_failed\ttrue"
  head -5 "$node_error_file" | sed 's/^/node_error\t/'
  rm -f "$node_error_file"
  if ! command -v sqlite3 >/dev/null 2>&1; then
    echo "sqlite3_cli_missing\ttrue"
    exit 2
  fi

  sql_quote() {
    printf "%s" "$1" | sed "s/'/''/g"
  }

  ident_quote() {
    printf "%s" "$1" | sed 's/"/""/g'
  }

  page_size="$(sqlite3 "$DB_FILE" 'PRAGMA page_size;' 2>/dev/null || true)"
  page_count="$(sqlite3 "$DB_FILE" 'PRAGMA page_count;' 2>/dev/null || true)"
  freelist_count="$(sqlite3 "$DB_FILE" 'PRAGMA freelist_count;' 2>/dev/null || true)"
  journal_mode="$(sqlite3 "$DB_FILE" 'PRAGMA journal_mode;' 2>/dev/null || true)"
  db_size="$(wc -c < "$DB_FILE" | tr -d ' ')"
  wal_size=0
  shm_size=0
  [[ -e "${DB_FILE}-wal" ]] && wal_size="$(wc -c < "${DB_FILE}-wal" | tr -d ' ')"
  [[ -e "${DB_FILE}-shm" ]] && shm_size="$(wc -c < "${DB_FILE}-shm" | tr -d ' ')"

  bytes_human() {
    awk -v bytes="$1" 'BEGIN {
      split("B KB MB GB", u, " ");
      v = bytes + 0; i = 1;
      while (v >= 1024 && i < 4) { v /= 1024; i++ }
      if (i == 1) printf "%.0f %s", v, u[i]; else printf "%.1f %s", v, u[i]
    }'
  }

  echo -e "db_file\t$DB_FILE"
  echo -e "db_size\t$(bytes_human "$db_size")\t$db_size"
  echo -e "wal_size\t$(bytes_human "$wal_size")\t$wal_size"
  echo -e "shm_size\t$(bytes_human "$shm_size")\t$shm_size"
  echo -e "page_size\t$page_size"
  echo -e "page_count\t$page_count"
  free_bytes=$(( ${page_size:-0} * ${freelist_count:-0} ))
  echo -e "freelist_count\t$freelist_count\tapprox $(bytes_human "$free_bytes")"
  echo -e "journal_mode\t$journal_mode"
  echo

  if sqlite3 "$DB_FILE" "SELECT name, SUM(pgsize) FROM dbstat GROUP BY name LIMIT 1;" >/dev/null 2>&1; then
    dbstat_available=1
  else
    dbstat_available=0
    echo -e "dbstat_unavailable\ttrue"
  fi

  tmp_stats="$(mktemp)"
  tmp_indexes="$(mktemp)"
  trap 'rm -f "$tmp_stats" "$tmp_indexes" "$node_error_file"' EXIT

  sqlite3 -noheader "$DB_FILE" "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;" |
    while IFS= read -r table; do
      [[ -z "$table" ]] && continue
      table_ident="$(ident_quote "$table")"
      table_lit="$(sql_quote "$table")"
      rows="$(sqlite3 "$DB_FILE" "SELECT COUNT(*) FROM \"$table_ident\";" 2>/dev/null || echo count_failed)"
      table_bytes=0
      if [[ "$dbstat_available" == "1" ]]; then
        table_bytes="$(sqlite3 "$DB_FILE" "SELECT COALESCE(SUM(pgsize),0) FROM dbstat WHERE name='$table_lit';" 2>/dev/null || echo 0)"
      fi
      index_bytes=0
      while IFS='|' read -r _seq index_name _rest; do
        [[ -z "$index_name" ]] && continue
        index_lit="$(sql_quote "$index_name")"
        bytes=0
        if [[ "$dbstat_available" == "1" ]]; then
          bytes="$(sqlite3 "$DB_FILE" "SELECT COALESCE(SUM(pgsize),0) FROM dbstat WHERE name='$index_lit';" 2>/dev/null || echo 0)"
        fi
        echo -e "${bytes}\t${table}\t${index_name}" >> "$tmp_indexes"
        index_bytes=$(( index_bytes + bytes ))
      done < <(sqlite3 -noheader "$DB_FILE" "PRAGMA index_list(\"$table_ident\");" 2>/dev/null)
      total_bytes=$(( table_bytes + index_bytes ))
      echo -e "${total_bytes}\t${table}\t${rows}\t${table_bytes}\t${index_bytes}" >> "$tmp_stats"
    done

  echo -e "table\trows\ttable_size\tindex_size\ttotal_size"
  sort -nr "$tmp_stats" | while IFS=$'\t' read -r total table rows table_bytes index_bytes; do
    echo -e "${table}\t${rows}\t$(bytes_human "$table_bytes")\t$(bytes_human "$index_bytes")\t$(bytes_human "$total")"
  done
  echo
  echo "top_indexes"
  sort -nr "$tmp_indexes" | head -30 | while IFS=$'\t' read -r bytes table index_name; do
    echo -e "${table}\t${index_name}\t$(bytes_human "$bytes")"
  done
fi
rm -f "$node_error_file"
