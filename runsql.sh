#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- 在 user_sports_profiles 表添加 median_invested 字段
ALTER TABLE user_sports_profiles ADD COLUMN median_invested REAL DEFAULT 0;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"