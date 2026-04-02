#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

-- 钱包监控状态表
CREATE TABLE IF NOT EXISTS wallet_monitor_state (
  address TEXT PRIMARY KEY,
  last_check_at INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);

"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"