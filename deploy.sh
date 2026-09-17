#!/bin/bash

set -euo pipefail

HERMES_ACTION=keep
case "${1:-}" in
  "") ;;
  --start-hermes) HERMES_ACTION=start ;;
  --restart-hermes) HERMES_ACTION=restart ;;
  *) echo "用法: bash deploy.sh [--start-hermes | --restart-hermes]"; exit 1 ;;
esac
if [ "$#" -gt 1 ]; then
  echo "❌ 一次只能指定一个 Hermes 参数"
  exit 1
fi

DEPLOY_USER="$(id -un)"
if [ "$DEPLOY_USER" != "ubuntu" ]; then
  echo "❌ 请使用 ubuntu 用户执行部署，不要使用 root 或 sudo bash deploy.sh"
  exit 1
fi

# --- 配置区域 ---
# deploy.sh 位于仓库根目录，因此不依赖调用命令时所在的目录。
REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$REPO_DIR/next"
LOG_DIR="/var/log/poly-lite"
REQUIRED_NODE_MAJOR=24
HERMES_APP="hermes-gateway"
HERMES_BIN="$HOME/.local/bin/hermes"
HERMES_WORK_DIR="$HOME/hermes-weather"

# @polymarket/client and the native SQLite binding must be installed for the
# same Node ABI.  Failing before touching the checkout prevents PM2 from
# starting a Node 20/22 process against dependencies installed for Node 24.
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" != "$REQUIRED_NODE_MAJOR" ]; then
  echo "❌ 需要 Node.js ${REQUIRED_NODE_MAJOR}；当前为 $(node --version)。请先升级运行时，再执行部署。"
  exit 1
fi

# This is the application deployment process set. Hermes is managed separately
# and must never be added here: routine releases must not interrupt its tasks.
# Keep it explicit so adding an
# entry to ecosystem.config.js cannot silently deploy an unrelated worker.
ACTIVE_PM2_APPS=(
  "next-app"
  "crypto-hourly-threshold-live"
  "crypto-15m-eth-threshold-live"
  "crypto-15m-btc-threshold-live"
)

# Retired services are removed on every deployment so an old PM2 dump cannot
# revive a weather, A-share, or experimental worker after a reboot.
RETIRED_PM2_APPS=(
  "scheduler"
  "weather-shadow"
  "weather-agent"
  "metar-trader"
  "hko-temperature"
  "copy-trade"
  "report-window-capture"
  "tomorrow-outlook"
  "weather-model-inference"
  "amsc-strategy-signals"
  "amsc-runways"
)

# These are the legacy local Python services installed by the former weather
# deployment. Missing units are expected on hosts that never ran them.
RETIRED_PYTHON_UNITS=(
  "poly-lite-weather-model-api.service"
  "poly-lite-weather-agent.service"
)

stop_pm2_apps() {
  local app
  for app in "$@"; do
    pm2 delete "$app" 2>/dev/null || true
  done
}

retire_legacy_python_services() {
  local unit
  local pids

  echo "🧹 停用已退役的 Python 天气服务..."
  for unit in "${RETIRED_PYTHON_UNITS[@]}"; do
    if sudo systemctl list-unit-files --type=service --no-legend "$unit" 2>/dev/null | grep -q "^$unit"; then
      sudo systemctl disable --now "$unit"
      echo "已停用 systemd 服务: $unit"
    fi
  done

  # Also handle an orphaned process from an earlier manual launch. The match
  # is intentionally restricted to the removed repo directories; do not kill
  # arbitrary Python processes on the host.
  pids="$(pgrep -u "$DEPLOY_USER" -f "$REPO_DIR/(agents/weather-agent|ml)/.*python" || true)"
  if [ -n "$pids" ]; then
    echo "终止遗留 Python 进程: $pids"
    kill -TERM $pids
  fi

  # A process that remains after its known unit was disabled is being managed
  # elsewhere. Fail rather than silently leaving a retired service running.
  sleep 1
  pids="$(pgrep -u "$DEPLOY_USER" -f "$REPO_DIR/(agents/weather-agent|ml)/.*python" || true)"
  if [ -n "$pids" ]; then
    echo "❌ 仍有遗留 Python 进程在运行；请检查其父进程或 systemd 配置："
    ps -fp $pids || true
    exit 1
  fi
}

verify_pm2_apps() {
  local status
  status="$(pm2 jlist | node -e '
let body = "";
process.stdin.on("data", chunk => { body += chunk; });
process.stdin.on("end", () => {
  const apps = JSON.parse(body);
  const required = ["next-app", "crypto-hourly-threshold-live", "crypto-15m-eth-threshold-live", "crypto-15m-btc-threshold-live"];
  const offline = required.filter(name => apps.find(app => app.name === name)?.pm2_env?.status !== "online");
  process.stdout.write(offline.join(","));
});
')"

  if [ -n "$status" ]; then
    echo "❌ 以下当前服务未处于 online 状态: $status"
    for app in "${ACTIVE_PM2_APPS[@]}"; do
      pm2 describe "$app" || true
    done
    exit 1
  fi
}

hermes_pm2_status() {
  pm2 jlist | node -e '
let body = "";
process.stdin.on("data", chunk => { body += chunk; });
process.stdin.on("end", () => {
  const apps = JSON.parse(body).filter(app => app.name === "hermes-gateway");
  if (apps.length > 1) throw new Error("Multiple hermes-gateway entries in PM2");
  process.stdout.write(apps[0]?.pm2_env?.status || "missing");
});
'
}

preflight_hermes() {
  [ "$HERMES_ACTION" != keep ] || return 0
  if [ ! -x "$HERMES_BIN" ] || [ ! -d "$HERMES_WORK_DIR" ]; then
    echo "❌ 请先确认 Hermes 已安装且工作目录存在: $HERMES_BIN / $HERMES_WORK_DIR"
    exit 1
  fi
  # Never take over an enabled systemd gateway: two supervisors would race
  # for the same Telegram bot, including after the next server reboot.
  local scope
  for scope in --user --system; do
    if systemctl "$scope" is-active --quiet hermes-gateway.service 2>/dev/null || \
       systemctl "$scope" is-enabled --quiet hermes-gateway.service 2>/dev/null; then
      echo "❌ 检测到 systemd 管理的 Hermes。请先停用该服务，再交给 PM2；普通部署无需迁移。"
      exit 1
    fi
  done
  local status
  status="$(hermes_pm2_status)"
  if [ "$status" != online ] && pgrep -u "$DEPLOY_USER" -f '[h]ermes.*gateway|[g]ateway\.run' >/dev/null; then
    echo "❌ 检测到已有 Gateway 进程，请先停止前台或其他管理器启动的 Gateway，避免重复收取 Telegram 消息。"
    exit 1
  fi
}

manage_hermes() {
  if [ "$HERMES_ACTION" = keep ]; then
    echo "⏭️ Hermes 保持原状（本次部署不启动、不重启）"
    return 0
  fi
  local status
  status="$(hermes_pm2_status)"
  if [ "$status" = online ] && [ "$HERMES_ACTION" = start ]; then
    echo "⏭️ Hermes 已在线，保持运行"
    return 0
  fi
  if [ "$status" = missing ]; then
    TZ='Asia/Shanghai' pm2 start "$HERMES_BIN" \
      --name "$HERMES_APP" --interpreter none \
      --cwd "$HERMES_WORK_DIR" --restart-delay 5000 \
      --output "$LOG_DIR/hermes-gateway.log" \
      --error "$LOG_DIR/hermes-gateway-error.log" --time \
      -- gateway run --external-supervisor
  else
    # Preserve the registered command, environment and working directory.
    pm2 restart "$HERMES_APP"
  fi
  if [ "$(hermes_pm2_status)" != online ]; then
    echo "❌ Hermes 未进入 online 状态，请检查 pm2 logs $HERMES_APP"
    exit 1
  fi
  echo "✅ Hermes 已交给 PM2；请通过 Telegram 验证实际收发消息"
}

echo "🚀 开始部署..."
preflight_hermes

# 初始化日志目录
echo "📁 初始化日志目录..."
if [ ! -d "$LOG_DIR" ]; then
  echo "创建日志目录: $LOG_DIR"
  sudo mkdir -p "$LOG_DIR"
  sudo chown -R "$DEPLOY_USER:$DEPLOY_USER" "$LOG_DIR"
  sudo chmod -R 755 "$LOG_DIR"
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
  echo "📦 检测到依赖变更，按锁文件重新安装依赖..."
  # Do not retain a better-sqlite3 binary built for an earlier Node ABI.
  npm ci
else
  echo "⏭️ 无依赖变更，跳过安装"
fi

# 构建项目 (构建时会读取 .env.production)
echo "🏗️ 开始构建..."
# Next.js 在生产构建末尾会做 lint/type check，默认 Node 堆内存可能只有 512MB，
# 低内存机器容易在这里 OOM。允许通过 NODE_MAX_OLD_SPACE_SIZE 覆盖。
BUILD_NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=${NODE_MAX_OLD_SPACE_SIZE:-768}"
echo "🧠 构建 NODE_OPTIONS=$BUILD_NODE_OPTIONS"
NODE_OPTIONS="$BUILD_NODE_OPTIONS" npm run build

# Authenticate or derive the durable CLOB L2 credential before taking down a
# healthy PM2 set. This does not read a market or submit an order, but catches
# missing wallet configuration and User-WS credential provisioning failures.
echo "🔐 预检 Polymarket V2 / User WS 凭证..."
npm run polymarket:v2-preflight -- --credentials-only

# Reconcile PM2 to the explicit current service set.
echo "♻️ 更新 PM2 服务..."
stop_pm2_apps "${RETIRED_PM2_APPS[@]}"

# Stop legacy Python services only after a successful build and after their
# possible PM2 wrappers are gone. This keeps a failed build from taking down
# the host and prevents PM2 from immediately respawning a terminated process.
retire_legacy_python_services

stop_pm2_apps "${ACTIVE_PM2_APPS[@]}"

# 设置 TZ 让 PM2 日志时间戳使用东八区。--only is a deployment guard:
# only the services declared above may be started by this script.
TZ='Asia/Shanghai' pm2 start ecosystem.config.js --only "$(IFS=,; echo "${ACTIVE_PM2_APPS[*]}")" --update-env
verify_pm2_apps
echo "✅ 当前 Next.js 与 Crypto 服务均已启动"

# Persist the successfully deployed application set even if optional Hermes
# startup fails afterwards. Hermes never belongs to ACTIVE_PM2_APPS.
pm2 save
manage_hermes
if [ "$HERMES_ACTION" != keep ]; then
  pm2 save
fi

echo "✅ 部署完成！"
echo "📋 当前进程:"
pm2 list
