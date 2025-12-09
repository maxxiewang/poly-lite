#!/bin/bash

# 数据库重置脚本（开发环境专用）
# 用途：快速清空并重建数据库

echo "🔄 Polylite 数据库重置工具"
echo "================================"
echo ""
echo "此脚本将："
echo "  1. 删除所有表和数据"
echo "  2. 重新创建表结构"
echo "  3. 准备好空数据库"
echo ""
echo "⚠️  警告：这将清空所有数据！"
echo ""

# 获取脚本所在目录
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

# 执行重置
python "$SCRIPT_DIR/init_sqlite_db.py" --reset

if [ $? -eq 0 ]; then
    echo ""
    echo "✅ 数据库重置成功！"
    echo ""
    echo "下一步："
    echo "  1. 启动开发服务器: npm run dev"
    echo "  2. 访问比赛列表页面"
    echo "  3. 点击「采集 Top Holders」开始采集数据"
else
    echo ""
    echo "❌ 数据库重置失败"
    exit 1
fi
