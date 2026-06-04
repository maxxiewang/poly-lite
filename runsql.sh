#!/bin/bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on

-- Cleanup old logs/snapshots and legacy Polymarket/smart-money tables.
-- This keeps table schemas intact.
-- Run with: DB_PATH=/path/to/poly_data.db bash runsql.sh

PRAGMA foreign_keys = OFF;

CREATE TEMP TABLE cleanup_targets(name TEXT PRIMARY KEY);
INSERT INTO cleanup_targets(name) VALUES
  ('scheduler_logs'),
  ('sync_logs'),
  ('llm_logs'),
  ('leaderboard_snapshots'),
  ('official_leaderboard'),
  ('event_positions'),
  ('user_positions'),
  ('smart_money_positions'),
  ('user_market_stats'),
  ('events'),
  ('event_info'),
  ('user_profiles'),
  ('user_sports_profiles'),
  ('user_weather_profiles');

SELECT 'BEFORE', m.name, s.n AS rows
FROM cleanup_targets m
LEFT JOIN (
  SELECT 'scheduler_logs' AS name, COUNT(*) AS n FROM scheduler_logs
  UNION ALL SELECT 'sync_logs', COUNT(*) FROM sync_logs
  UNION ALL SELECT 'llm_logs', COUNT(*) FROM llm_logs
  UNION ALL SELECT 'leaderboard_snapshots', COUNT(*) FROM leaderboard_snapshots
  UNION ALL SELECT 'official_leaderboard', COUNT(*) FROM official_leaderboard
  UNION ALL SELECT 'event_positions', COUNT(*) FROM event_positions
  UNION ALL SELECT 'user_positions', COUNT(*) FROM user_positions
  UNION ALL SELECT 'smart_money_positions', COUNT(*) FROM smart_money_positions
  UNION ALL SELECT 'user_market_stats', COUNT(*) FROM user_market_stats
  UNION ALL SELECT 'events', COUNT(*) FROM events
  UNION ALL SELECT 'event_info', COUNT(*) FROM event_info
  UNION ALL SELECT 'user_profiles', COUNT(*) FROM user_profiles
  UNION ALL SELECT 'user_sports_profiles', COUNT(*) FROM user_sports_profiles
  UNION ALL SELECT 'user_weather_profiles', COUNT(*) FROM user_weather_profiles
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

DELETE FROM event_positions
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'event_positions');

DELETE FROM user_positions
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_positions');

DELETE FROM smart_money_positions
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'smart_money_positions');

DELETE FROM user_market_stats
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_market_stats');

DELETE FROM events
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'events');

DELETE FROM event_info
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'event_info');

DELETE FROM user_profiles
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_profiles');

DELETE FROM user_sports_profiles
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_sports_profiles');

DELETE FROM user_weather_profiles
WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_weather_profiles');

SELECT 'AFTER', m.name, s.n AS rows
FROM cleanup_targets m
LEFT JOIN (
  SELECT 'scheduler_logs' AS name, COUNT(*) AS n FROM scheduler_logs
  UNION ALL SELECT 'sync_logs', COUNT(*) FROM sync_logs
  UNION ALL SELECT 'llm_logs', COUNT(*) FROM llm_logs
  UNION ALL SELECT 'leaderboard_snapshots', COUNT(*) FROM leaderboard_snapshots
  UNION ALL SELECT 'official_leaderboard', COUNT(*) FROM official_leaderboard
  UNION ALL SELECT 'event_positions', COUNT(*) FROM event_positions
  UNION ALL SELECT 'user_positions', COUNT(*) FROM user_positions
  UNION ALL SELECT 'smart_money_positions', COUNT(*) FROM smart_money_positions
  UNION ALL SELECT 'user_market_stats', COUNT(*) FROM user_market_stats
  UNION ALL SELECT 'events', COUNT(*) FROM events
  UNION ALL SELECT 'event_info', COUNT(*) FROM event_info
  UNION ALL SELECT 'user_profiles', COUNT(*) FROM user_profiles
  UNION ALL SELECT 'user_sports_profiles', COUNT(*) FROM user_sports_profiles
  UNION ALL SELECT 'user_weather_profiles', COUNT(*) FROM user_weather_profiles
) s ON s.name = m.name
WHERE EXISTS (
  SELECT 1 FROM sqlite_master
  WHERE type = 'table' AND name = m.name
);

PRAGMA foreign_keys = ON;

-- Uncomment during a low-traffic window if you need SQLite to release disk space immediately.
-- VACUUM;
SQL
