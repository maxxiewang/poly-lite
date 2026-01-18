#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
INSERT INTO scheduler_status (type, is_running) VALUES ('signals_refresh', 0);
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"