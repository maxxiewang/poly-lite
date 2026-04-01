#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- 删除旧表（清空历史数据）
DROP TABLE IF EXISTS user_weather_profiles;

-- 创建新表结构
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
  
  -- 盈亏比表现
  profit_factor REAL DEFAULT 0,         -- 盈亏比 (总盈利/总亏损)
  avg_win REAL DEFAULT 0,               -- 平均单笔盈利
  avg_loss REAL DEFAULT 0,              -- 平均单笔亏损
  
  -- 专精度（Weather 投资占比）
  weather_concentration REAL DEFAULT 0, -- Weather投资/总投资 (0-1)
  
  -- 统计数据
  total_trades INTEGER DEFAULT 0,       -- 总交易数
  
  total_invested REAL DEFAULT 0,        -- 总投入
  total_realized_gain REAL DEFAULT 0,   -- 总已实现盈亏
  
  -- 时间
  created_at TEXT,
  last_updated_at TEXT
);

"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"