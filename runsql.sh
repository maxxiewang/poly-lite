#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="
UPDATE weather_cities SET wu_path = 'cn/guangzhou/ZGGG' WHERE name_cn = '广州';
UPDATE weather_cities SET wu_path = 'cn/qingdao/ZSQD' WHERE name_cn = '青岛';
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
