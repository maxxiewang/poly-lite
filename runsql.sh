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

-- 创建索引
CREATE INDEX IF NOT EXISTS idx_obs_city_key ON weather_observations(city_key);
CREATE INDEX IF NOT EXISTS idx_obs_time ON weather_observations(created_at);

-- ==========================================
-- 3. 初始化GeoVisEarth采集任务
-- ==========================================
INSERT INTO weather_collection_tasks (city_key, city_name, collector_key, enabled, interval_minutes, note)
VALUES 
    ('ZBAA', '北京首都', 'geovis', 1, 6, 'GeoVisEarth 6要素实况'),
    ('ZUUU', '成都双流', 'geovis', 1, 6, 'GeoVisEarth 6要素实况'),
    ('ZUCK', '重庆江北', 'geovis', 1, 6, 'GeoVisEarth 6要素实况'),
    ('ZSPD', '上海浦东', 'geovis', 1, 6, 'GeoVisEarth 6要素实况'),
    ('ZGSZ', '深圳宝安', 'geovis', 1, 6, 'GeoVisEarth 6要素实况'),
    ('ZHHH', '武汉天河', 'geovis', 1, 6, 'GeoVisEarth 6要素实况'),
    ('ZGGG', '广州白云', 'geovis', 1, 6, 'GeoVisEarth 6要素实况'),
    ('ZSQD', '青岛胶东', 'geovis', 1, 6, 'GeoVisEarth 6要素实况')
ON CONFLICT(city_key) DO UPDATE SET
    collector_key = excluded.collector_key,
    enabled = excluded.enabled,
    interval_minutes = excluded.interval_minutes,
    note = excluded.note,
    updated_at = datetime('now');
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
