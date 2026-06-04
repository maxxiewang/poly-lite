#!/bin/bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

-- Low-risk cleanup for old logs/snapshots. This keeps table schemas intact.
-- Run with: DB_PATH=/path/to/poly_data.db bash runsql.sh

PRAGMA foreign_keys = OFF;

CREATE TEMP TABLE cleanup_targets(name TEXT PRIMARY KEY);
INSERT INTO cleanup_targets(name) VALUES
  ('scheduler_logs'),
  ('sync_logs'),
  ('llm_logs'),
  ('leaderboard_snapshots'),
  ('official_leaderboard');

SELECT 'BEFORE', m.name, s.n AS rows
FROM cleanup_targets m
LEFT JOIN (
  SELECT 'scheduler_logs' AS name, COUNT(*) AS n FROM scheduler_logs
  UNION ALL SELECT 'sync_logs', COUNT(*) FROM sync_logs
  UNION ALL SELECT 'llm_logs', COUNT(*) FROM llm_logs
  UNION ALL SELECT 'leaderboard_snapshots', COUNT(*) FROM leaderboard_snapshots
  UNION ALL SELECT 'official_leaderboard', COUNT(*) FROM official_leaderboard
) s ON s.name = m.name
WHERE EXISTS (
  SELECT 1 FROM sqlite_master
  WHERE type = 'table' AND name = m.name
);

DELETE FROM scheduler_logs
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'scheduler_logs');

DELETE FROM sync_logs
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sync_logs');

DELETE FROM llm_logs
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'llm_logs');

DELETE FROM leaderboard_snapshots
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'leaderboard_snapshots');

DELETE FROM official_leaderboard
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'official_leaderboard');

SELECT 'AFTER', m.name, s.n AS rows
FROM cleanup_targets m
LEFT JOIN (
  SELECT 'scheduler_logs' AS name, COUNT(*) AS n FROM scheduler_logs
  UNION ALL SELECT 'sync_logs', COUNT(*) FROM sync_logs
  UNION ALL SELECT 'llm_logs', COUNT(*) FROM llm_logs
  UNION ALL SELECT 'leaderboard_snapshots', COUNT(*) FROM leaderboard_snapshots
  UNION ALL SELECT 'official_leaderboard', COUNT(*) FROM official_leaderboard
) s ON s.name = m.name
WHERE EXISTS (
  SELECT 1 FROM sqlite_master
  WHERE type = 'table' AND name = m.name
);

PRAGMA foreign_keys = ON;

-- Uncomment during a low-traffic window if you need SQLite to release disk space immediately.
-- VACUUM;
SQL
