#!/bin/bash

# Poly-Lite 快速启动脚本
# 适合新电脑快速部署

echo "============================================================"
echo "Poly-Lite 快速启动"
echo "============================================================"

# 1. 检查 Python
echo ""
echo "1. 检查 Python..."
if command -v python &> /dev/null; then
    PYTHON_VERSION=$(python --version)
    echo "  ✓ $PYTHON_VERSION"
else
    echo "  ❌ 未找到 Python，请先安装 Python 3.8+"
    exit 1
fi

# 2. 检查 Node.js
echo ""
echo "2. 检查 Node.js..."
if command -v node &> /dev/null; then
    NODE_VERSION=$(node --version)
    echo "  ✓ Node.js $NODE_VERSION"
else
    echo "  ❌ 未找到 Node.js，请先安装 Node.js 16+"
    exit 1
fi

# 3. 安装 Python 依赖（如果需要）
echo ""
echo "3. 检查 Python 依赖..."
if [ -f "requirements.txt" ]; then
    echo "  ├─ 安装 Python 依赖..."
    pip install -r requirements.txt -q
    echo "  ✓ Python 依赖安装完成"
else
    echo "  ├─ 未找到 requirements.txt，跳过"
fi

# 4. 安装 Node.js 依赖
echo ""
echo "4. 检查 Node.js 依赖..."
if [ ! -d "next/node_modules" ]; then
    echo "  ├─ 安装 Node.js 依赖..."
    cd next && npm install && cd ..
    echo "  ✓ Node.js 依赖安装完成"
else
    echo "  ✓ Node.js 依赖已安装"
fi

# 5. 初始化数据库
echo ""
echo "5. 初始化数据库..."
read -p "是否需要清空数据库？(y/N): " RESET_DB
if [ "$RESET_DB" = "y" ] || [ "$RESET_DB" = "Y" ]; then
    python next/init_sqlite_db.py --drop-all --force
else
    python next/init_sqlite_db.py
fi

# 6. 完成
echo ""
echo "============================================================"
echo "✅ 初始化完成！"
echo "============================================================"
echo ""
echo "下一步："
echo "  1. 启动开发服务器: cd next && npm run dev"
echo "  2. 访问: http://localhost:3000"
echo "  3. 测试: python backend/tmp/test_event_time_enricher.py"
echo ""
