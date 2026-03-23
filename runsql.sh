#!/bin/bash

# ==========================================
# ↓↓↓↓↓ 在下面引号里写 SQL ↓↓↓↓↓
# ==========================================

sql="

CREATE INDEX idx_events_sports_enddate ON events(is_sports_game, enddate);
"

# ==========================================
# 执行命令 (不用动)
sqlite3 -header -column ./poly_data.db "$sql"