#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root: sudo bash $0"
  exit 1
fi

APP_ROOT="${POLY_LITE_APP_ROOT:-/var/www/next-app/poly-lite}"
APP_USER="${POLY_LITE_APP_USER:-poly-lite}"
NODE_MAJOR="${POLY_LITE_NODE_MAJOR:-22}"

if ! id "${APP_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash "${APP_USER}"
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates \
  curl \
  git \
  build-essential \
  pkg-config \
  python3 \
  python3-dev \
  python3-venv \
  sqlite3 \
  libsqlite3-dev \
  libgomp1 \
  rsync

if ! command -v node >/dev/null 2>&1 || [[ "$(node --version | tr -d v | cut -d. -f1)" != "${NODE_MAJOR}" ]]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi

npm install --global pm2
mkdir -p "${APP_ROOT}" /var/log/poly-lite
chown -R "${APP_USER}:${APP_USER}" "${APP_ROOT}" /var/log/poly-lite

cat >/etc/sysctl.d/99-poly-lite-inference.conf <<'EOF'
vm.swappiness=10
EOF
sysctl --system >/dev/null

echo
echo "Runtime environment ready."
echo "app_root=${APP_ROOT}"
echo "app_user=${APP_USER}"
echo "node=$(node --version)"
echo "npm=$(npm --version)"
echo "python=$(python3 --version)"
echo "pm2=$(pm2 --version | tail -1)"
echo "sqlite=$(sqlite3 --version | awk '{print $1}')"
echo
echo "Next step: upload the repository and run ops/install-seoul-runtime.sh"
