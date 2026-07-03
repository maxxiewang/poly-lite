#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./poly_data.db}"

# 用法：
# 1. 把要下掉的城市机场码填到 DISABLE_AIRPORT_CODES。
# 2. 把要新增/恢复的城市填到 ADD_OR_ENABLE_CITIES。
# 3. 生产执行：DB_PATH=/var/www/next-app/poly-lite/poly_data.db ./runsql.sh
#
# 注意：
# - name_en 必须和 Polymarket event slug 里的城市名一致。
#   例如 name_en='Hong Kong' 会找：
#   highest-temperature-in-hong-kong-on-july-3-2026
# - timezone 必须是合法 IANA 时区，否则欧美跨日盘口会找错日期。
# - airport_code 用作城市标识，尽量不要复用错误机场码。

DISABLE_AIRPORT_CODES=(
  "WIHH" # Jakarta
  "DNMM" # Lagos
)

# 字段顺序：
# airport_code|name_en|name_cn|country|country_en|timezone|utc_offset|sort_order
ADD_OR_ENABLE_CITIES=(
  "RPLL|Manila|马尼拉|菲律宾|Philippines|Asia/Manila|UTC+8|48"
  "OPKC|Karachi|卡拉奇|巴基斯坦|Pakistan|Asia/Karachi|UTC+5|49"
)

quote_sql() {
  printf "%s" "$1" | sed "s/'/''/g"
}

sqlite3 "$DB_PATH" <<'SQL'
.echo on
.timer on
PRAGMA foreign_keys = ON;
SQL

for code in "${DISABLE_AIRPORT_CODES[@]}"; do
  [[ -n "$code" ]] || continue
  safe_code="$(quote_sql "$code")"
  sqlite3 "$DB_PATH" <<SQL
.echo on
.timer on
UPDATE weather_cities
SET is_active = 0,
    updated_at = datetime('now')
WHERE UPPER(airport_code) = UPPER('$safe_code');
SQL
done

for row in "${ADD_OR_ENABLE_CITIES[@]}"; do
  [[ -n "$row" ]] || continue
  IFS='|' read -r airport_code name_en name_cn country country_en timezone utc_offset sort_order <<<"$row"

  safe_airport_code="$(quote_sql "$airport_code")"
  safe_name_en="$(quote_sql "$name_en")"
  safe_name_cn="$(quote_sql "$name_cn")"
  safe_country="$(quote_sql "$country")"
  safe_country_en="$(quote_sql "$country_en")"
  safe_timezone="$(quote_sql "$timezone")"
  safe_utc_offset="$(quote_sql "$utc_offset")"
  safe_sort_order="${sort_order:-999}"

  sqlite3 "$DB_PATH" <<SQL
.echo on
.timer on
UPDATE weather_cities
SET
  name_en = '$safe_name_en',
  name_cn = '$safe_name_cn',
  country = '$safe_country',
  country_en = '$safe_country_en',
  timezone = '$safe_timezone',
  utc_offset = '$safe_utc_offset',
  is_active = 1,
  sort_order = $safe_sort_order,
  updated_at = datetime('now')
WHERE UPPER(airport_code) = UPPER('$safe_airport_code');

INSERT INTO weather_cities (
  name_en,
  name_cn,
  country,
  country_en,
  timezone,
  utc_offset,
  airport_code,
  is_active,
  sort_order,
  trading_notes_log,
  created_at,
  updated_at
)
SELECT
  '$safe_name_en',
  '$safe_name_cn',
  '$safe_country',
  '$safe_country_en',
  '$safe_timezone',
  '$safe_utc_offset',
  '$safe_airport_code',
  1,
  $safe_sort_order,
  '',
  datetime('now'),
  datetime('now')
WHERE NOT EXISTS (
  SELECT 1
  FROM weather_cities
  WHERE UPPER(airport_code) = UPPER('$safe_airport_code')
);
SQL
done

sqlite3 "$DB_PATH" <<'SQL'
.headers on
.mode column
SELECT id, name_en, name_cn, airport_code, timezone, is_active, sort_order
FROM weather_cities
ORDER BY sort_order ASC, id ASC;
SQL
