#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
SELECT name FROM sqlite_master WHERE type='table';
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"