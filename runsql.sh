#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
-- ==========================================
-- 1. 给 weather_cities 表新增字段
-- ==========================================
ALTER TABLE weather_cities ADD COLUMN geovis_area_code TEXT;
ALTER TABLE weather_cities ADD COLUMN geovis_label TEXT;
ALTER TABLE weather_cities ADD COLUMN geovis_lon REAL;
ALTER TABLE weather_cities ADD COLUMN geovis_lat REAL;

-- ==========================================
-- 2. 新建 weather_observations 表
-- ==========================================
CREATE TABLE IF NOT EXISTS weather_observations (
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
-- 3. 初始化7个国内机场的GeoVisEarth区域代码
-- ==========================================
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101010100', geovis_label = '北京,北京市,北京' WHERE airport_code = 'ZBAA';
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101270106', geovis_label = '四川,成都市,成都' WHERE airport_code = 'ZUUU';
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101040700', geovis_label = '重庆,重庆市,重庆' WHERE airport_code = 'ZUCK';
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101020600', geovis_label = '上海,上海市,上海' WHERE airport_code = 'ZSPD';
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101280605', geovis_label = '广东,深圳市,深圳' WHERE airport_code = 'ZGSZ';
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101200103', geovis_label = '湖北,武汉市,武汉' WHERE airport_code = 'ZHHH';

-- ==========================================
-- 4. 新增广州和青岛机场
-- ==========================================
INSERT INTO weather_cities (id, legacy_id, name_en, name_cn, country, country_en, timezone, utc_offset, airport_name, airport_code, latitude, longitude, is_active, sort_order)
VALUES (101, 101, 'Guangzhou', '广州', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Guangzhou Baiyun Airport', 'ZGGG', 23.3959, 113.2988, 1, 101);

INSERT INTO weather_cities (id, legacy_id, name_en, name_cn, country, country_en, timezone, utc_offset, airport_name, airport_code, latitude, longitude, is_active, sort_order)
VALUES (102, 102, 'Qingdao', '青岛', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Qingdao Jiaodong Airport', 'ZSQD', 36.3619, 120.0881, 1, 102);

-- 初始化新增机场的GeoVisEarth区域代码
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101280105', geovis_label = '广东,广州市,广州' WHERE airport_code = 'ZGGG';
UPDATE weather_cities SET geovis_area_code = 'WTX_CH101120205', geovis_label = '山东,青岛市,青岛' WHERE airport_code = 'ZSQD';
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
