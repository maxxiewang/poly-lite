#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- 在 user_profiles 表添加 wallet_created_at 字段（钱包创建时间）
ALTER TABLE user_profiles ADD COLUMN wallet_created_at TEXT;

-- 在 user_profiles 表添加 closed_positions_count 字段（已结算仓位数量）
ALTER TABLE user_profiles ADD COLUMN closed_positions_count INTEGER DEFAULT 0;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"