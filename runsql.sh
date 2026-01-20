#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL，随便改 ↓↓↓↓↓
# ==========================================

sql="
SELECT 
  'Table Info' as type,
  name,
  type,
  notnull,
  dflt_value,
  pk
FROM pragma_table_info('official_leaderboard')
UNION ALL
SELECT 
  'Index' as type,
  name,
  sql,
  NULL,
  NULL,
  NULL
FROM pragma_index_list('official_leaderboard');
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"