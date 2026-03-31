#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="


-- 添加 category 字段（如果表已存在）
ALTER TABLE official_leaderboard ADD COLUMN category TEXT DEFAULT 'sports';
-- 按分类+时间查询
CREATE INDEX idx_official_lb_category_period ON official_leaderboard(category, time_period);

-- 按分类+排名查询
CREATE INDEX idx_official_lb_category_rank ON official_leaderboard(category, time_period, rank);

"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"