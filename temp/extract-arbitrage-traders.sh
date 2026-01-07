#!/bin/bash

# 数据库路径（相对于脚本所在目录的上一级）
DB_PATH="../poly_data.db"
OUTPUT_FILE="arbitrage_traders.txt"

# 检查数据库文件是否存在
if [ ! -f "$DB_PATH" ]; then
    echo "错误: 数据库文件不存在: $DB_PATH"
    exit 1
fi

# 查询套利分数大于80的trader_id并保存到文件
echo "正在查询套利分数大于80的用户..."
sqlite3 "$DB_PATH" "SELECT trader_id FROM user_profiles WHERE arbitrage_score > 80;" > "$OUTPUT_FILE"

# 检查查询结果
if [ ! -s "$OUTPUT_FILE" ]; then
    echo "警告: 没有找到套利分数大于80的用户"
    echo "生成的文件为空: $OUTPUT_FILE"
else
    # 统计数量
    COUNT=$(wc -l < "$OUTPUT_FILE")
    echo "查询完成！"
    echo "找到 $COUNT 个套利分数大于80的用户"
    echo "trader_id已保存到: $OUTPUT_FILE"
    echo ""
    echo "前5个trader_id预览:"
    head -5 "$OUTPUT_FILE"
fi
