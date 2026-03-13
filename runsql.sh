#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- 在 user_sports_profiles 表添加 win_rate_factor 字段（胜率因子 0.8-1.1）
ALTER TABLE user_sports_profiles ADD COLUMN win_rate_factor REAL DEFAULT 1.0;

-- 在 user_sports_profiles 表添加 true_win_rate 字段（真实胜率，已剔除小额测试单）
ALTER TABLE user_sports_profiles ADD COLUMN true_win_rate REAL DEFAULT 0.0;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"