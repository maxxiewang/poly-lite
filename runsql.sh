#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
CREATE TABLE IF NOT EXISTS weather_city_trading_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id INTEGER NOT NULL,
  note TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (city_id) REFERENCES weather_cities(id)
);

CREATE INDEX IF NOT EXISTS idx_weather_city_trading_logs_city_time
  ON weather_city_trading_logs(city_id, created_at DESC);

INSERT INTO weather_city_trading_logs (city_id, note, source, created_at, updated_at)
SELECT id, trading_notes_log, 'legacy_trading_notes_log', updated_at, updated_at
FROM weather_cities
WHERE IFNULL(trading_notes_log, '') <> ''
  AND NOT EXISTS (
    SELECT 1
    FROM weather_city_trading_logs
    WHERE weather_city_trading_logs.city_id = weather_cities.id
      AND weather_city_trading_logs.source = 'legacy_trading_notes_log'
  );

SELECT COUNT(*) AS weather_city_trading_logs_count FROM weather_city_trading_logs;

"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
