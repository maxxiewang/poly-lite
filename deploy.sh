#!/bin/bash

# --- 配置区域 ---
# 1. 设置应用所在的子目录 (相对于当前脚本的位置)
# 或者直接写绝对路径: /var/www/next-app/poly-lite/next
APP_DIR="/var/www/next-app/poly-lite/next"

# 2. PM2 进程名称
APP_NAME="next-app"

echo "🚀 开始部署..."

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
    pm2 reload $APP_NAME --update-env
else
    # 在 next 目录下启动
    pm2 start npm --name "$APP_NAME" -- start
fi

echo "✅ 部署完成！"