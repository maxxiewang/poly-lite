#!/usr/bin/env bash
set -euo pipefail

APP_ROOT="${POLY_LITE_APP_ROOT:-/var/www/next-app/poly-lite}"
APP_USER="${POLY_LITE_APP_USER:-root}"
ML_ROOT="${APP_ROOT}/ml"
NEXT_ROOT="${APP_ROOT}/next"
VENV="${ML_ROOT}/.venv-production"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root: sudo bash $0"
  exit 1
fi

if [[ ! -f "${ML_ROOT}/pyproject.toml" || ! -f "${NEXT_ROOT}/package.json" ]]; then
  echo "Repository is incomplete under ${APP_ROOT}. Upload it before running this script."
  exit 1
fi

python3 -m venv "${VENV}"
"${VENV}/bin/python" -m pip install --upgrade pip setuptools wheel

# Explicit CPU index prevents the Linux server from pulling CUDA runtime wheels.
"${VENV}/bin/pip" install \
  --index-url https://download.pytorch.org/whl/cpu \
  --extra-index-url https://pypi.org/simple \
  "torch==2.8.0"
"${VENV}/bin/pip" install -r "${ML_ROOT}/requirements-production.txt"
"${VENV}/bin/pip" install --no-deps "${ML_ROOT}"

cd "${NEXT_ROOT}"

# The existing Next.js application is already deployed. This feature adds no
# Node dependency, so do not run npm install/rebuild or disturb the web service.
if [[ ! -x "${NEXT_ROOT}/node_modules/.bin/tsx" ]]; then
  echo "Existing Next.js dependencies are missing: ${NEXT_ROOT}/node_modules/.bin/tsx"
  echo "Deploy the existing Next.js application first; this script will not replace its node_modules."
  exit 1
fi
node -e "require('better-sqlite3'); console.log('existing better-sqlite3: OK')"

"${VENV}/bin/python" - <<'PY'
import lightgbm
import numpy
import pandas
import torch

print(f"torch={torch.__version__} cuda={torch.cuda.is_available()}")
print(f"lightgbm={lightgbm.__version__}")
print(f"numpy={numpy.__version__}")
print(f"pandas={pandas.__version__}")
PY

mkdir -p /var/log/poly-lite

cat >/etc/systemd/system/poly-lite-weather-model-api.service <<EOF
[Unit]
Description=Poly Lite airport Tmax inference API
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${ML_ROOT}
Environment=PYTHONUNBUFFERED=1
ExecStart=${VENV}/bin/python -m zbaa_tmax.inference_server --registry ${ML_ROOT}/configs/inference_registry.local.json --host 127.0.0.1 --port 8081
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now poly-lite-weather-model-api.service

cd "${NEXT_ROOT}"
pm2 delete weather-model-inference >/dev/null 2>&1 || true
pm2 start ecosystem.config.js --only weather-model-inference --update-env
pm2 save

echo "Production environment and services installed."
echo "Python API: poly-lite-weather-model-api.service"
echo "Next worker: weather-model-inference (PM2)"
