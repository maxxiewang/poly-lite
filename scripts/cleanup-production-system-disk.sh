#!/usr/bin/env bash
set -euo pipefail

# Removes disposable production caches and logs. It never touches SQLite data,
# environment files, PM2 configuration, source code, or node_modules.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NEXT_DIR="${NEXT_DIR:-$ROOT_DIR/next}"
CONFIRM="${CONFIRM:-NO}"
JOURNAL_KEEP_SIZE="${JOURNAL_KEEP_SIZE:-200M}"

bytes_human() {
  awk -v bytes="$1" 'BEGIN {
    split("B KB MB GB", u, " ");
    v = bytes + 0; i = 1;
    while (v >= 1024 && i < 4) { v /= 1024; i++ }
    if (i == 1) printf "%.0f %s", v, u[i]; else printf "%.1f %s", v, u[i]
  }'
}

path_size() {
  local path="$1"
  if [[ -e "$path" ]]; then
    du -sk "$path" 2>/dev/null | awk '{print $1 * 1024}'
  else
    echo 0
  fi
}

print_candidate() {
  local label="$1"
  local path="$2"
  local size
  size="$(path_size "$path")"
  printf '%-28s %10s  %s\n' "$label" "$(bytes_human "$size")" "$path"
}

print_state() {
  local label="$1"
  echo "===== $label ====="
  date -u +"%Y-%m-%dT%H:%M:%SZ"
  df -h /
  echo
  print_candidate "Next build cache" "$NEXT_DIR/.next/cache"
  print_candidate "PM2 logs" "${PM2_HOME:-/root/.pm2}/logs"
  print_candidate "npm cache" "/root/.npm/_cacache"
  print_candidate "APT package cache" "/var/cache/apt/archives"
  print_candidate "APT package lists" "/var/lib/apt/lists"
  echo
}

clear_dir_contents() {
  local label="$1"
  local path="$2"
  if [[ ! -d "$path" ]]; then
    echo "skip_missing $label: $path"
    return
  fi

  local before
  before="$(path_size "$path")"
  find "$path" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
  echo "cleared $label: $(bytes_human "$before")"
}

clear_pm2_logs() {
  local log_dir="${PM2_HOME:-/root/.pm2}/logs"
  if [[ ! -d "$log_dir" ]]; then
    echo "skip_missing PM2 logs: $log_dir"
    return
  fi

  local before
  before="$(path_size "$log_dir")"
  if command -v pm2 >/dev/null 2>&1; then
    # PM2 truncates active log files in place, releasing disk safely.
    pm2 flush
  else
    # Do not unlink active logs: the owning process could keep disk blocks open.
    find "$log_dir" -type f -exec truncate -s 0 -- {} +
  fi
  echo "cleared PM2 logs: $(bytes_human "$before")"
}

print_state "before"

cat <<MSG
Cleanup plan:
- Clear Next.js incremental build cache only: $NEXT_DIR/.next/cache
- Clear PM2 stdout/error logs only: ${PM2_HOME:-/root/.pm2}/logs
- Clear root npm download cache only: /root/.npm/_cacache
- Clear downloaded APT packages and stale package index files
- Retain systemd journal at most: $JOURNAL_KEEP_SIZE

Not touched: poly_data.db, SQLite WAL/SHM, .env files, source code,
node_modules, PM2 process configuration, and all trading/signal state.
MSG

if [[ "$CONFIRM" != "YES" ]]; then
  echo
  echo "DRY RUN ONLY. To execute:"
  echo "  CONFIRM=YES bash scripts/cleanup-production-system-disk.sh"
  exit 0
fi

clear_dir_contents "Next build cache" "$NEXT_DIR/.next/cache"
clear_pm2_logs
clear_dir_contents "npm cache" "/root/.npm/_cacache"

if command -v apt-get >/dev/null 2>&1; then
  apt-get clean
  rm -rf /var/lib/apt/lists/*
  echo "cleared APT caches"
else
  echo "skip_apt_cache: apt-get not found"
fi

if command -v journalctl >/dev/null 2>&1; then
  journalctl --vacuum-size="$JOURNAL_KEEP_SIZE" || true
else
  echo "skip_journal: journalctl not found"
fi

print_state "after"
echo "System disk cache cleanup finished."
