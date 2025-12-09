#!/bin/bash

# --- 配置区域 ---
# 你的 Next.js 代码所在的真实子目录
APP_DIR="/var/www/next-app/poly-lite/next"
# PM2 中的进程名称
APP_NAME="next-app"

echo "🚀 开始部署..."

# 1. 进入代码目录
cd $APP_DIR

# 2. 安装依赖 (防止本地新增了包服务器不知道)
echo "📦 检查依赖..."
npm install

# 3. 构建项目
echo "🏗️ 开始构建..."
# 这一步会读取当前目录下的 .env.production
npm run build

# 4. 重启服务
echo "♻️ 重载 PM2..."
# 判断进程是否存在：存在就重载，不存在就启动
if pm2 list | grep -q "$APP_NAME"; then
    pm2 reload $APP_NAME --update-env
else
    # 注意：这里是在 next 子目录下启动
    pm2 start npm --name "$APP_NAME" -- start
fi

echo "✅ 部署完成！"