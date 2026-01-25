#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
-- 如果表已存在，添加 title 字段
ALTER TABLE smart_money_positions ADD COLUMN title TEXT;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"