#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- 在 user_profiles 表添加 last_event_time 字段
ALTER TABLE user_profiles ADD COLUMN last_event_time TEXT;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"