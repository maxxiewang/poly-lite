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
# 执行命令 (不用动)
# ==========================================

if [ -n "$(echo "$sql" | tr -d '[:space:]')" ]; then
  sqlite3 -header -column "$DB" "$sql"
fi

sqlite3 -header -column "$DB" "PRAGMA table_info(llm_logs);"