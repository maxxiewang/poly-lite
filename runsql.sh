#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- ==========================================
-- 2. 删除并重建 weather_observations 表
-- ==========================================
DROP TABLE IF EXISTS weather_observations;

CREATE TABLE weather_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_key TEXT NOT NULL,
    source TEXT NOT NULL,
    temp_c REAL,
    rh_pct REAL,
    pressure_hpa REAL,
    weather_code TEXT,
    weather_text TEXT,
    wind_desc TEXT,
    wind_speed_desc TEXT,
    payload_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);


"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
