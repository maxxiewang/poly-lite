#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
-- 在 user_sports_profiles 表添加 remark 字段
ALTER TABLE user_sports_profiles ADD COLUMN remark TEXT DEFAULT '';

-- 创建 monitor_config 表
CREATE TABLE IF NOT EXISTS monitor_config (
  market TEXT PRIMARY KEY,
  enabled INTEGER DEFAULT 0,
  min_score INTEGER DEFAULT 65,
  updated_at TEXT
);
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"