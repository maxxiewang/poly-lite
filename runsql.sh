#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
-- 重命名 total_pnl 为 overall_pnl
ALTER TABLE user_profiles RENAME COLUMN total_pnl TO overall_pnl;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"