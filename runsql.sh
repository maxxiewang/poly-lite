#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
-- 为 user_positions 表添加 current_value 索引
CREATE INDEX idx_user_pos_current_value ON user_positions(current_value);

-- 为 user_sports_profiles 添加复合索引
CREATE INDEX idx_sports_prof_score_trader ON user_sports_profiles(smart_score, trader_id);
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"