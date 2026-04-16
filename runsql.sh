#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
UPDATE weather_collection_tasks
SET enabled = 0,
    updated_at = datetime('now')
WHERE city_key = 'chengdu';
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
