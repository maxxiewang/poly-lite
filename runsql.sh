#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

UPDATE weather_cities SET 
wu_path = 'tr/istanbul' 
WHERE name_cn = '伊斯坦布尔';


"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"
