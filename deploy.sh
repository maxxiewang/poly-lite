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
ML_DIR="$REPO_DIR/ml"
ML_PYTHON="$ML_DIR/.venv-production/bin/python"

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

# The inference API imports zbaa_tmax from the production virtualenv. A plain
# git pull only updates the repository, not the already installed site-package.
# Install the local package in editable mode (without dependencies/network), so
# imports resolve directly to ml/src instead of a stale wheel copy in site-packages.
if [ ! -x "$ML_PYTHON" ]; then
  echo "❌ Python推理环境不存在: $ML_PYTHON"
  echo "请先执行: sudo bash ops/install-seoul-runtime.sh"
  exit 1
fi
echo "🐍 同步Python推理代码..."
EXPECTED_ML_SOURCE="$ML_DIR/src/zbaa_tmax/online_inference.py"
CURRENT_ML_SOURCE="$("$ML_PYTHON" -c 'import zbaa_tmax.online_inference as m; print(m.__file__)' 2>/dev/null || true)"
if [ "$CURRENT_ML_SOURCE" != "$EXPECTED_ML_SOURCE" ]; then
  echo "📦 首次切换或修复Python仓库直连..."
  "$ML_PYTHON" -m pip install \
    --no-deps \
    --no-build-isolation \
    --editable \
    "$ML_DIR"
else
  echo "⏭️ Python已经直连仓库源码，跳过重复安装"
fi
"$ML_PYTHON" - "$ML_DIR" <<'PY'
import inspect
import json
import sys
from pathlib import Path

import zbaa_tmax.online_inference as inference

ml_root = Path(sys.argv[1]).resolve()
expected_source = ml_root / "src/zbaa_tmax/online_inference.py"
actual_source = Path(inference.__file__).resolve()
assert actual_source == expected_source, f"loaded stale module: {actual_source}"
assert "fusionPredictionC" in inspect.getsource(inference.StationModelRuntime.predict)

registry_path = ml_root / "configs/inference_registry.local.json"
registry = json.loads(registry_path.read_text(encoding="utf-8"))
stations = registry.get("stations", {})
assert stations, "production inference registry is empty"
allowed_routes = {"metar", "taf_metar_fusion"}
legacy_route_hours = 0

for station, registration in stations.items():
    bundle = (registry_path.parent / registration["bundle"]).resolve()
    manifest_path = bundle / "manifest.json"
    assert manifest_path.is_file(), f"{station}: missing manifest {manifest_path}"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert str(manifest.get("station", "")).upper() == station.upper(), (
        f"{station}: manifest station mismatch: {manifest.get('station')}"
    )
    hours = manifest.get("hours", {})
    for hour in manifest.get("decision_hours_local", []):
        metadata = hours.get(str(hour))
        assert metadata is not None, f"{station}: missing hour {hour} metadata"
        configured_route = metadata.get("production_route")
        resolved_route = inference.production_prediction_route(station, int(hour), metadata)
        assert resolved_route in allowed_routes, (
            f"{station} hour {hour}: invalid resolved route {resolved_route}"
        )
        if configured_route is None:
            legacy_route_hours += 1
        else:
            assert configured_route in allowed_routes, (
                f"{station} hour {hour}: invalid configured route {configured_route}"
            )
            assert resolved_route == configured_route

print(f"✅ Python生产代码已直连仓库源码: {actual_source}")
print(f"✅ 已校验全部 {len(stations)} 个生产机场: {','.join(stations)}")
if legacy_route_hours:
    print(f"ℹ️ 其中 {legacy_route_hours} 个旧版时次使用已冻结的兼容路线规则")
PY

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

# Python推理服务由systemd管理。必须先完成重启和健康检查，再启动调用它的Worker。
if systemctl cat poly-lite-weather-model-api.service >/dev/null 2>&1; then
  echo "🐍 重启Python推理服务..."
  sudo systemctl restart poly-lite-weather-model-api.service
  INFERENCE_HEALTHY=false
  for _ in {1..15}; do
    if curl -fsS http://127.0.0.1:8081/healthz >/dev/null; then
      INFERENCE_HEALTHY=true
      break
    fi
    sleep 1
  done
  if [ "$INFERENCE_HEALTHY" != true ]; then
    echo "❌ Python推理服务重启后未通过健康检查，停止启动PM2 Worker"
    sudo systemctl status poly-lite-weather-model-api.service --no-pager || true
    exit 1
  fi
  echo "✅ Python推理服务健康检查通过"
else
  echo "❌ 未安装Python推理systemd服务，请先执行: sudo bash ops/install-seoul-runtime.sh"
  exit 1
fi

# 重启服务
echo "♻️ 重启 PM2..."
# 停止所有相关进程
pm2 delete next-app 2>/dev/null || true
pm2 delete scheduler 2>/dev/null || true
pm2 delete weather-shadow 2>/dev/null || true
# 已下线 Worker：仅清理可能残留的旧 PM2 进程，ecosystem.config.js 不会重新启动它们。
pm2 delete metar-trader 2>/dev/null || true
pm2 delete hko-temperature 2>/dev/null || true
pm2 delete copy-trade 2>/dev/null || true
pm2 delete report-window-capture 2>/dev/null || true
pm2 delete tomorrow-outlook 2>/dev/null || true
pm2 delete weather-com-forecast 2>/dev/null || true
pm2 delete weather-model-inference 2>/dev/null || true
pm2 delete model-agreement-trader 2>/dev/null || true
pm2 delete amsc-strategy-signals 2>/dev/null || true
pm2 delete amsc-runways 2>/dev/null || true
# 使用 ecosystem.config.js 启动仍在启用的 Web 与后台服务。
# 设置 TZ 让 PM2 日志时间戳使用东八区
TZ='Asia/Shanghai' pm2 start ecosystem.config.js --update-env
pm2 save

echo "✅ 部署完成！"
echo "📋 当前进程:"
pm2 list
