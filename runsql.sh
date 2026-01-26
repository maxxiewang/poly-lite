#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
-- 添加 size_history 字段
ALTER TABLE smart_money_positions ADD COLUMN size_history TEXT;

-- 添加 value_history 字段
ALTER TABLE smart_money_positions ADD COLUMN value_history TEXT;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"