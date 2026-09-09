#!/bin/bash

set -euo pipefail

DEPLOY_USER="$(id -un)"
if [ "$DEPLOY_USER" != "ubuntu" ]; then
  echo "❌ 请使用 ubuntu 用户执行部署，不要使用 root 或 sudo bash deploy.sh"
  exit 1
fi

# --- 配置区域 ---
# deploy.sh 位于仓库根目录，因此不依赖调用命令时所在的目录。
REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$REPO_DIR/next"

echo "🚀 开始部署..."

# 初始化日志目录
echo "📁 初始化日志目录..."
if [ ! -d "/var/log/poly-lite" ]; then
  echo "创建日志目录: /var/log/poly-lite"
  sudo mkdir -p /var/log/poly-lite
  sudo chown -R "$DEPLOY_USER:$DEPLOY_USER" /var/log/poly-lite
  sudo chmod -R 755 /var/log/poly-lite
fi

# 拉取最新代码。只接受 main 的快进更新，不覆盖服务器本地修改。
cd "$REPO_DIR"
echo "📥 拉取最新代码..."
if [ "$(git branch --show-current)" != "main" ]; then
  echo "❌ 当前分支不是 main，请切换到 main 后重试"
  exit 1
fi
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "❌ 检测到服务器存在尚未提交的代码修改，已停止部署"
  echo "请先执行 git status 检查，不会自动覆盖这些修改"
  exit 1
fi

OLD_REV="$(git rev-parse HEAD)"
git pull --ff-only origin main
NEW_REV="$(git rev-parse HEAD)"

NEXT_DEPS_CHANGED=false
if [ "$OLD_REV" != "$NEW_REV" ] && \
  git diff --name-only "$OLD_REV" "$NEW_REV" -- \
    next/package.json next/package-lock.json next/npm-shrinkwrap.json | grep -q .; then
  NEXT_DEPS_CHANGED=true
fi

# 进入 Next.js 代码目录
cd "$APP_DIR"

# 检查是否需要安装依赖（如果 package.json 有变化）
if [ "$NEXT_DEPS_CHANGED" = true ]; then
  echo "📦 检测到依赖变更，安装依赖..."
  npm install
else
  echo "⏭️ 无依赖变更，跳过安装"
fi

# 构建项目 (构建时会读取 .env.production)
echo "🏗️ 开始构建..."
# Next.js 在生产构建末尾会做 lint/type check，默认 Node 堆内存可能只有 512MB，
# 低内存机器容易在这里 OOM。允许通过 NODE_MAX_OLD_SPACE_SIZE 覆盖。
export NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=${NODE_MAX_OLD_SPACE_SIZE:-768}"
echo "🧠 NODE_OPTIONS=$NODE_OPTIONS"
npm run build

# 重启服务
echo "♻️ 重启 PM2..."
# 停止所有相关进程
pm2 delete next-app 2>/dev/null || true
# Temporarily disabled and omitted from ecosystem.config.js.  Keep this active
# deletion so deployment stops a residual scheduler on the production host.
pm2 delete scheduler 2>/dev/null || true
pm2 delete weather-shadow 2>/dev/null || true
pm2 delete weather-agent 2>/dev/null || true
# 已下线 Worker：仅清理可能残留的旧 PM2 进程，ecosystem.config.js 不会重新启动它们。
pm2 delete metar-trader 2>/dev/null || true
pm2 delete hko-temperature 2>/dev/null || true
pm2 delete copy-trade 2>/dev/null || true
pm2 delete report-window-capture 2>/dev/null || true
pm2 delete tomorrow-outlook 2>/dev/null || true
pm2 delete weather-model-inference 2>/dev/null || true
pm2 delete amsc-strategy-signals 2>/dev/null || true
pm2 delete amsc-runways 2>/dev/null || true
pm2 delete crypto-hourly-threshold-live 2>/dev/null || true
# 使用 ecosystem.config.js 启动仍在启用的 Web 与后台服务。
# 设置 TZ 让 PM2 日志时间戳使用东八区
TZ='Asia/Shanghai' pm2 start ecosystem.config.js --update-env

# The crypto worker has no HTTP endpoint by design. Verify PM2 accepted it as an
# online process here; a database/configuration crash must fail deployment
# instead of silently leaving automated execution absent.
CRYPTO_WORKER_STATUS="$(pm2 jlist | node -e '
let body="";
process.stdin.on("data", chunk => { body += chunk; });
process.stdin.on("end", () => {
  const apps = JSON.parse(body);
  const app = apps.find(item => item.name === "crypto-hourly-threshold-live");
  process.stdout.write(app?.pm2_env?.status ?? "missing");
});
')"
if [ "$CRYPTO_WORKER_STATUS" != "online" ]; then
  echo "❌ BTC/ETH 1h交易Worker未处于online状态: $CRYPTO_WORKER_STATUS"
  pm2 describe crypto-hourly-threshold-live || true
  pm2 logs crypto-hourly-threshold-live --lines 100 --nostream || true
  exit 1
fi
echo "✅ BTC/ETH 1h交易Worker已启动"

pm2 save

echo "✅ 部署完成！"
echo "📋 当前进程:"
pm2 list
