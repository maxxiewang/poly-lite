#!/bin/bash

# --- 配置区域 ---
# 1. 设置应用所在的子目录 (相对于当前脚本的位置)
# 或者直接写绝对路径: /var/www/next-app/poly-lite/next
APP_DIR="/var/www/next-app/poly-lite/next"

# 2. PM2 进程名称
APP_NAME="next-app"

echo "🚀 开始部署..."

# 拉取最新代码
cd /var/www/next-app/poly-lite
echo "📥 拉取最新代码..."
git pull

# 进入 Next.js 代码目录
cd $APP_DIR

# 安装依赖
echo "📦 检查依赖..."
npm install

# 构建项目 (构建时会读取 .env.production)
echo "🏗️ 开始构建..."
npm run build

# 重启服务
echo "♻️ 重载 PM2..."
if pm2 list | grep -q "$APP_NAME"; then
    pm2 delete $APP_NAME
fi
# 使用 ecosystem.config.js 启动，确保 cwd 正确
pm2 start ecosystem.config.js
pm2 save

echo "✅ 部署完成！"