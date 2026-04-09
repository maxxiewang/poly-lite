#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="


-- 天气城市配置表
CREATE TABLE IF NOT EXISTS weather_city_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_key TEXT NOT NULL,
  city_name TEXT NOT NULL,
  country_code TEXT,
  timezone TEXT NOT NULL,
  anchor_station_id TEXT,
  anchor_station_name TEXT,
  geovis_area_code TEXT,
  geovis_label TEXT,
  geovis_lon REAL,
  geovis_lat REAL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_key, anchor_station_id, geovis_area_code)
);

CREATE INDEX IF NOT EXISTS idx_weather_city_configs_city_key
  ON weather_city_configs(city_key);

CREATE INDEX IF NOT EXISTS idx_weather_city_configs_active
  ON weather_city_configs(is_active, city_key);

-- 天气时序观测表
CREATE TABLE IF NOT EXISTS weather_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_key TEXT NOT NULL,
  station_group TEXT NOT NULL,
  source TEXT NOT NULL,
  source_station_id TEXT,
  source_station_name TEXT,
  geovis_area_code TEXT,
  geovis_location_key TEXT,
  geovis_location_type TEXT,
  timezone TEXT NOT NULL,
  source_time_raw TEXT,
  observed_at_utc TEXT NOT NULL,
  observed_at_local TEXT NOT NULL,
  temp_c REAL,
  dewpoint_c REAL,
  spread_c REAL,
  real_temp_c REAL,
  rh_pct REAL,
  wind_dir_deg REAL,
  wind_speed_mps REAL,
  wind_gust_mps REAL,
  cloud_cover_pct REAL,
  cloud_code INTEGER,
  radiation_wm2 REAL,
  precip_1h_mm REAL,
  precip_3h_mm REAL,
  precip_6h_mm REAL,
  precip_12h_mm REAL,
  precip_24h_mm REAL,
  visibility_m REAL,
  pressure_hpa REAL,
  pressure_3h_change_hpa REAL,
  pressure_24h_change_hpa REAL,
  temp_1h_max_c REAL,
  temp_1h_max_time_local TEXT,
  temp_24h_change_c REAL,
  uv_level REAL,
  weather_code TEXT,
  weather_text TEXT,
  payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_key, source, source_station_id, geovis_location_key, observed_at_utc)
);

CREATE INDEX IF NOT EXISTS idx_weather_observations_city_time
  ON weather_observations(city_key, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_weather_observations_city_group_time
  ON weather_observations(city_key, station_group, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_weather_observations_source_time
  ON weather_observations(source, observed_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_weather_observations_area_time
  ON weather_observations(geovis_area_code, observed_at_utc DESC);

"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
