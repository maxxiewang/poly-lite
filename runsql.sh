#!/bin/bash
set -e

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

DB="./poly_data.db"

sql="
-- 默认只做迁移 + 打印表结构
"

# ==========================================
# 最小迁移：只补一个可为空字段 reasoning（可重复执行）
# ==========================================

has_reasoning=$(sqlite3 "$DB" -noheader "SELECT 1 FROM pragma_table_info('llm_logs') WHERE name='reasoning' LIMIT 1;")
if [ "$has_reasoning" != "1" ]; then
  echo "[runsql] 新增 llm_logs.reasoning 列..."
  sqlite3 "$DB" "ALTER TABLE llm_logs ADD COLUMN reasoning TEXT;"
else
  echo "[runsql] llm_logs.reasoning 已存在，跳过"
fi

# ==========================================
# event_positions 表：新增套利信号和套利说明字段（可重复执行）
# ==========================================

has_arbitrage_intensity=$(sqlite3 "$DB" -noheader "SELECT 1 FROM pragma_table_info('event_positions') WHERE name='arbitrage_intensity' LIMIT 1;")
if [ "$has_arbitrage_intensity" != "1" ]; then
  echo "[runsql] 新增 event_positions.arbitrage_intensity 列..."
  sqlite3 "$DB" "ALTER TABLE event_positions ADD COLUMN arbitrage_intensity INTEGER DEFAULT 0;"
else
  echo "[runsql] event_positions.arbitrage_intensity 已存在，跳过"
fi

has_arbitrage_description=$(sqlite3 "$DB" -noheader "SELECT 1 FROM pragma_table_info('event_positions') WHERE name='arbitrage_description' LIMIT 1;")
if [ "$has_arbitrage_description" != "1" ]; then
  echo "[runsql] 新增 event_positions.arbitrage_description 列..."
  sqlite3 "$DB" "ALTER TABLE event_positions ADD COLUMN arbitrage_description TEXT;"
else
  echo "[runsql] event_positions.arbitrage_description 已存在，跳过"
fi

# ==========================================
# user_profiles 表：新增体育盈亏和总盈亏字段（可重复执行）
# ==========================================

has_sports_pnl=$(sqlite3 "$DB" -noheader "SELECT 1 FROM pragma_table_info('user_profiles') WHERE name='sports_pnl' LIMIT 1;")
if [ "$has_sports_pnl" != "1" ]; then
  echo "[runsql] 新增 user_profiles.sports_pnl 列..."
  sqlite3 "$DB" "ALTER TABLE user_profiles ADD COLUMN sports_pnl REAL DEFAULT 0;"
else
  echo "[runsql] user_profiles.sports_pnl 已存在，跳过"
fi

has_total_pnl=$(sqlite3 "$DB" -noheader "SELECT 1 FROM pragma_table_info('user_profiles') WHERE name='total_pnl' LIMIT 1;")
if [ "$has_total_pnl" != "1" ]; then
  echo "[runsql] 新增 user_profiles.total_pnl 列..."
  sqlite3 "$DB" "ALTER TABLE user_profiles ADD COLUMN total_pnl REAL DEFAULT 0;"
else
  echo "[runsql] user_profiles.total_pnl 已存在，跳过"
fi

# ==========================================
# 执行命令 (不用动)
# ==========================================

if [ -n "$(echo "$sql" | tr -d '[:space:]')" ]; then
  sqlite3 -header -column "$DB" "$sql"
fi

sqlite3 -header -column "$DB" "PRAGMA table_info(llm_logs);"