#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
-- 创建调度器状态表
CREATE TABLE IF NOT EXISTS scheduler_status (
  type TEXT PRIMARY KEY,
  is_running INTEGER DEFAULT 0,
  last_run_at TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);

-- 创建调度器日志表
CREATE TABLE IF NOT EXISTS scheduler_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  details TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- 创建索引
CREATE INDEX IF NOT EXISTS idx_scheduler_logs_type_timestamp ON scheduler_logs(type, timestamp DESC);

-- 初始化状态记录
INSERT OR IGNORE INTO scheduler_status (type, is_running) VALUES ('auto_collect', 0);
INSERT OR IGNORE INTO scheduler_status (type, is_running) VALUES ('profile_refresh', 0);

-- 验证
SELECT '=== scheduler_status ===' as info;
SELECT * FROM scheduler_status;
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"