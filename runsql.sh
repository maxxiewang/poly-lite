#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
INSERT INTO weather_collection_tasks (
  city_key, city_name, collector_key, enabled, interval_minutes, note, updated_at
)
VALUES (
  'wuhan', 'Wuhan', 'wuhan', 1, 15, '武汉天气升温链采集任务', datetime('now')
)
ON CONFLICT(city_key) DO UPDATE SET
  city_name = excluded.city_name,
  collector_key = excluded.collector_key,
  enabled = excluded.enabled,
  interval_minutes = excluded.interval_minutes,
  note = excluded.note,
  updated_at = excluded.updated_at;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
