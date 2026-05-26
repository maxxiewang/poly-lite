#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
DROP TABLE IF EXISTS weather_cities;

CREATE TABLE weather_cities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  legacy_id INTEGER UNIQUE,
  name_en TEXT NOT NULL,
  name_cn TEXT NOT NULL,
  country TEXT NOT NULL,
  country_en TEXT NOT NULL,
  timezone TEXT NOT NULL,
  utc_offset TEXT,
  airport_name TEXT,
  airport_code TEXT,
  wu_path TEXT,
  latitude REAL,
  longitude REAL,
  grade TEXT,
  trading_notes_log TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_weather_cities_active_sort
  ON weather_cities(is_active, sort_order, id);

CREATE INDEX idx_weather_cities_airport_code
  ON weather_cities(airport_code);

INSERT INTO weather_cities (
  legacy_id, name_en, name_cn, country, country_en, timezone, utc_offset,
  airport_name, airport_code, wu_path, latitude, longitude, sort_order
)
VALUES
  (1, 'Wellington', '惠灵顿', '新西兰', 'New Zealand', 'Pacific/Auckland', 'UTC+12', 'Wellington International Airport', 'NZWN', 'nz/wellington/NZWN', -41.3271, 174.808, 1),
  (2, 'Seoul', '首尔', '韩国', 'South Korea', 'Asia/Seoul', 'UTC+9', 'Incheon International Airport', 'RKSI', 'kr/incheon/RKSI', 37.4691, 126.4505, 2),
  (3, 'Tokyo', '东京', '日本', 'Japan', 'Asia/Tokyo', 'UTC+9', 'Tokyo Haneda Airport', 'RJTT', 'jp/tokyo/RJTT', 35.5494, 139.7798, 3),
  (39, 'Busan', '釜山', '韩国', 'South Korea', 'Asia/Seoul', 'UTC+9', 'Gimhae International Airport', 'RKPK', 'kr/busan/RKPK', 35.1796, 128.9382, 4),
  (4, 'Beijing', '北京', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Beijing Capital Airport', 'ZBAA', 'cn/beijing/ZBAA', 40.0801, 116.5846, 5),
  (5, 'Chengdu', '成都', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Chengdu Shuangliu Airport', 'ZUUU', 'cn/chengdu/ZUUU', 30.5785, 103.9471, 6),
  (6, 'Chongqing', '重庆', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Chongqing Jiangbei Airport', 'ZUCK', 'cn/chongqing/ZUCK', 29.7192, 106.6417, 7),
  (7, 'Shanghai', '上海', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Shanghai Pudong International Airport', 'ZSPD', 'cn/shanghai/ZSPD', 31.1478, 121.7981, 8),
  (8, 'Shenzhen', '深圳', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Shenzhen Bao''an Airport', 'ZGSZ', 'cn/shenzhen/ZGSZ', 22.6393, 113.8107, 9),
  (9, 'Taipei', '台北', '中国', 'China', 'Asia/Taipei', 'UTC+8', 'Taipei Songshan Airport', 'RCSS', 'tw/taipei/RCSS', 25.0697, 121.5525, 10),
  (10, 'Wuhan', '武汉', '中国', 'China', 'Asia/Shanghai', 'UTC+8', 'Wuhan Tianhe Airport', 'ZHHH', 'cn/wuhan/ZHHH', 30.7748, 114.2081, 11),
  (11, 'Hong Kong', '香港', '中国香港', 'Hong Kong', 'Asia/Hong_Kong', 'UTC+8', 'Hong Kong International Airport', 'VHHH', NULL, 22.308, 113.9185, 12),
  (12, 'Singapore', '新加坡', '新加坡', 'Singapore', 'Asia/Singapore', 'UTC+8', 'Singapore Changi Airport', 'WSSS', 'sg/singapore/WSSS', 1.3644, 103.9915, 13),
  (40, 'Kuala Lumpur', '吉隆坡', '马来西亚', 'Malaysia', 'Asia/Kuala_Lumpur', 'UTC+8', 'Kuala Lumpur International Airport', 'WMKK', 'my/sepang-district/WMKK', 2.7456, 101.7072, 14),
  (41, 'Jakarta', '雅加达', '印度尼西亚', 'Indonesia', 'Asia/Jakarta', 'UTC+7', 'Halim Perdanakusuma International Airport', 'WIHH', NULL, -6.2672, 106.8917, 15),
  (13, 'Lucknow', '勒克瑙', '印度', 'India', 'Asia/Kolkata', 'UTC+5:30', 'Lucknow Airport', 'VILK', 'in/lucknow/VILK', 26.7606, 80.8893, 16),
  (14, 'Moscow', '莫斯科', '俄罗斯', 'Russia', 'Europe/Moscow', 'UTC+3', 'Moscow Vnukovo Airport', 'UUWW', NULL, 55.5915, 37.2615, 17),
  (15, 'Ankara', '安卡拉', '土耳其', 'Turkey', 'Europe/Istanbul', 'UTC+3', 'Ankara Esenboga Airport', 'LTAC', 'tr/%C3%A7ubuk/LTAC', 40.1281, 32.9951, 18),
  (16, 'Istanbul', '伊斯坦布尔', '土耳其', 'Turkey', 'Europe/Istanbul', 'UTC+3', 'Istanbul Airport', 'LTFM', NULL, 41.2753, 28.7519, 19),
  (42, 'Jeddah', '吉达', '沙特阿拉伯', 'Saudi Arabia', 'Asia/Riyadh', 'UTC+3', 'King Abdulaziz International Airport', 'OEJN', 'sa/jeddah/OEJN', 21.6702, 39.1525, 20),
  (17, 'Tel Aviv', '特拉维夫', '以色列', 'Israel', 'Asia/Jerusalem', 'UTC+2', 'Ben Gurion Airport', 'LLBG', NULL, 32.0114, 34.8867, 21),
  (43, 'Helsinki', '赫尔辛基', '芬兰', 'Finland', 'Europe/Helsinki', 'UTC+2', 'Helsinki Airport', 'EFHK', 'fi/vantaa/EFHK', 60.3172, 24.9633, 22),
  (44, 'Cape Town', '开普敦', '南非', 'South Africa', 'Africa/Johannesburg', 'UTC+2', 'Cape Town International Airport', 'FACT', 'za/matroosfontein/FACT', -33.97, 18.5975, 23),
  (18, 'Warsaw', '华沙', '波兰', 'Poland', 'Europe/Warsaw', 'UTC+1', 'Warsaw Chopin Airport', 'EPWA', 'pl/warsaw/EPWA', 52.1657, 20.9671, 24),
  (19, 'Paris', '巴黎', '法国', 'France', 'Europe/Paris', 'UTC+1', 'Paris Charles de Gaulle Airport', 'LFPG', NULL, 49.0097, 2.5479, 25),
  (20, 'Milan', '米兰', '意大利', 'Italy', 'Europe/Rome', 'UTC+1', 'Milano Malpensa Airport', 'LIMC', 'it/milan/LIMC', 45.6286, 8.7236, 26),
  (21, 'Munich', '慕尼黑', '德国', 'Germany', 'Europe/Berlin', 'UTC+1', 'Munich Airport', 'EDDM', 'de/munich/EDDM', 48.3538, 11.7861, 27),
  (22, 'Madrid', '马德里', '西班牙', 'Spain', 'Europe/Madrid', 'UTC+1', 'Adolfo Suarez Madrid-Barajas Airport', 'LEMD', 'es/madrid/LEMD', 40.4722, -3.5608, 28),
  (45, 'Amsterdam', '阿姆斯特丹', '荷兰', 'Netherlands', 'Europe/Amsterdam', 'UTC+1', 'Amsterdam Airport Schiphol', 'EHAM', 'nl/schiphol/EHAM', 52.3105, 4.7683, 29),
  (46, 'Lagos', '拉各斯', '尼日利亚', 'Nigeria', 'Africa/Lagos', 'UTC+1', 'Murtala Muhammed International Airport', 'DNMM', NULL, 6.5774, 3.3212, 30),
  (23, 'London', '伦敦', '英国', 'UK', 'Europe/London', 'UTC+0', 'London City Airport', 'EGLC', 'gb/london/EGLC', 51.5053, 0.0553, 31),
  (24, 'Buenos Aires', '布宜诺斯艾利斯', '阿根廷', 'Argentina', 'America/Argentina/Buenos_Aires', 'UTC-3', 'Ezeiza International Airport', 'SAEZ', 'ar/ezeiza/SAEZ', -34.8222, -58.5358, 32),
  (25, 'Sao Paulo', '圣保罗', '巴西', 'Brazil', 'America/Sao_Paulo', 'UTC-3', 'Sao Paulo-Guarulhos International Airport', 'SBGR', 'br/guarulhos/SBGR', -23.4294, -46.4686, 33),
  (26, 'Toronto', '多伦多', '加拿大', 'Canada', 'America/Toronto', 'UTC-5', 'Toronto Pearson Airport', 'CYYZ', 'ca/mississauga/CYYZ', 43.6777, -79.6248, 34),
  (27, 'NYC', '纽约', '美国', 'USA', 'America/New_York', 'UTC-5', 'LaGuardia Airport', 'KLGA', 'us/ny/new-york-city/KLGA', 40.7747, -73.8719, 35),
  (28, 'Miami', '迈阿密', '美国', 'USA', 'America/New_York', 'UTC-5', 'Miami International Airport', 'KMIA', 'us/fl/miami/KMIA', 25.7959, -80.287, 36),
  (47, 'Panama City', '巴拿马城', '巴拿马', 'Panama', 'America/Panama', 'UTC-5', 'Marcos A. Gelabert International Airport', 'MPMG', 'pa/panama-city/MPMG', 8.97334, -79.555603, 37),
  (29, 'Atlanta', '亚特兰大', '美国', 'USA', 'America/New_York', 'UTC-5', 'Hartsfield-Jackson Atlanta Airport', 'KATL', 'us/ga/atlanta/KATL', 33.6407, -84.4277, 38),
  (30, 'Chicago', '芝加哥', '美国', 'USA', 'America/Chicago', 'UTC-6', 'Chicago O''Hare Airport', 'KORD', 'us/il/chicago/KORD', 41.9742, -87.9073, 39),
  (31, 'Austin', '奥斯汀', '美国', 'USA', 'America/Chicago', 'UTC-6', 'Austin-Bergstrom Airport', 'KAUS', 'us/tx/austin/KAUS', 30.1975, -97.6664, 40),
  (32, 'Dallas', '达拉斯', '美国', 'USA', 'America/Chicago', 'UTC-6', 'Dallas Love Field', 'KDAL', 'us/tx/dallas/KDAL', 32.8471, -96.8517, 41),
  (33, 'Houston', '休斯顿', '美国', 'USA', 'America/Chicago', 'UTC-6', 'William P. Hobby Airport', 'KHOU', 'us/tx/houston/KHOU', 29.6456, -95.2789, 42),
  (34, 'Mexico City', '墨西哥城', '墨西哥', 'Mexico', 'America/Mexico_City', 'UTC-6', 'Mexico City International Airport', 'MMMX', 'mx/mexico-city/MMMX', 19.4361, -99.0719, 43),
  (35, 'Denver', '丹佛', '美国', 'USA', 'America/Denver', 'UTC-7', 'Buckley Space Force Base', 'KBKF', 'us/co/aurora/KBKF', 39.71, -104.7575, 44),
  (36, 'Los Angeles', '洛杉矶', '美国', 'USA', 'America/Los_Angeles', 'UTC-8', 'Los Angeles International Airport', 'KLAX', 'us/ca/los-angeles/KLAX', 33.9416, -118.4085, 45),
  (37, 'San Francisco', '旧金山', '美国', 'USA', 'America/Los_Angeles', 'UTC-8', 'San Francisco International Airport', 'KSFO', 'us/ca/san-francisco/KSFO', 37.6213, -122.379, 46),
  (38, 'Seattle', '西雅图', '美国', 'USA', 'America/Los_Angeles', 'UTC-8', 'Seattle-Tacoma Airport', 'KSEA', 'us/wa/seatac/KSEA', 47.4502, -122.3088, 47);


CREATE TABLE weather_daily_fetch_control (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city_id INTEGER NOT NULL,
  target_date TEXT NOT NULL,
  should_fetch INTEGER NOT NULL DEFAULT 1,
  reason TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(city_id, target_date)
);

SELECT COUNT(*) AS weather_cities_count FROM weather_cities;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
