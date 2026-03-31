#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
CREATE TABLE user_weather_profiles (
  -- 主键
  trader_id TEXT PRIMARY KEY,
  trader_name TEXT,
  
  -- 核心评分
  smart_score REAL DEFAULT 0,           -- 综合得分 0-100
  smart_level TEXT DEFAULT 'NOISE',     -- ELITE(70+)/SHARP(60+)/SKILLED(40+)/NOISE
  smart_label TEXT DEFAULT '样本不足',   -- 中文标签
  
  -- 整体表现
  total_roi REAL DEFAULT 0,             -- 整体ROI (realized_pnl / invested)
  total_win_rate REAL DEFAULT 0,        -- 整体胜率
  
  -- 大仓位表现（核心，防大单撑起来）
  big_trade_roi REAL DEFAULT 0,         -- 大仓位ROI
  big_trade_win_rate REAL DEFAULT 0,    -- 大仓位胜率
  big_trade_threshold REAL DEFAULT 50,  -- 大仓位门槛($)
  
  -- 统计数据
  total_trades INTEGER DEFAULT 0,       -- 总交易数
  big_trades_count INTEGER DEFAULT 0,   -- 大仓位交易数
  
  total_invested REAL DEFAULT 0,        -- 总投入
  total_realized_gain REAL DEFAULT 0,   -- 总已实现盈亏
  
  -- 时间
  created_at TEXT,
  last_updated_at TEXT
);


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