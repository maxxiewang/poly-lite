#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
-- 创建 smart_money_positions 表
CREATE TABLE IF NOT EXISTS smart_money_positions (
  event_id TEXT NOT NULL,
  trader_id TEXT NOT NULL,
  asset TEXT NOT NULL,
  condition_id TEXT,
  outcome TEXT,
  outcome_index INTEGER,
  size REAL DEFAULT 0,
  current_value REAL DEFAULT 0,
  initial_value REAL DEFAULT 0,
  cash_pnl REAL DEFAULT 0,
  smart_score INTEGER,
  market_type TEXT,
  first_seen_at TEXT,
  updated_at TEXT,
  PRIMARY KEY (event_id, trader_id, asset)
);

-- 创建索引
CREATE INDEX IF NOT EXISTS idx_smp_event ON smart_money_positions(event_id);
CREATE INDEX IF NOT EXISTS idx_smp_trader ON smart_money_positions(trader_id);
CREATE INDEX IF NOT EXISTS idx_smp_updated ON smart_money_positions(updated_at);
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"