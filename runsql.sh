#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
UPDATE weather_collection_tasks
SET city_name = 'Chengdu',
    collector_key = 'chengdu',
    interval_minutes = 15,
    note = '成都天气升温链采集任务',
    updated_at = datetime('now')
WHERE city_key = 'chengdu';

"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
