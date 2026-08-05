#!/usr/bin/env bash
set -euo pipefail

APP_ROOT="${POLY_LITE_APP_ROOT:-/var/www/next-app/poly-lite}"
ML_ROOT="${APP_ROOT}/ml"
NEXT_ROOT="${APP_ROOT}/next"
VENV="${ML_ROOT}/.venv-production"
CLEAN_INSTALL=false

if [[ "${1:-}" == "--clean" ]]; then
  CLEAN_INSTALL=true
elif [[ -n "${1:-}" ]]; then
  echo "Usage: sudo bash $0 [--clean]"
  exit 1
fi

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root: sudo bash $0"
  exit 1
fi

if [[ ! -f "${ML_ROOT}/pyproject.toml" || ! -f "${NEXT_ROOT}/package.json" ]]; then
  echo "Repository is incomplete under ${APP_ROOT}. Upload it before running this script."
  exit 1
fi

APP_USER="${POLY_LITE_APP_USER:-ubuntu}"
APP_HOME="$(getent passwd "${APP_USER}" | cut -d: -f6)"
if [[ -z "${APP_HOME}" ]]; then
  echo "Cannot determine home directory for ${APP_USER}"
  exit 1
fi

run_as_app() {
  if [[ "${APP_USER}" == "root" ]]; then
    env HOME="${APP_HOME}" "$@"
  else
    runuser -u "${APP_USER}" -- env HOME="${APP_HOME}" "$@"
  fi
}

if [[ "${CLEAN_INSTALL}" == "true" ]]; then
  echo "Cleaning only generated Python runtime/build directories..."
  systemctl stop poly-lite-weather-model-api.service >/dev/null 2>&1 || true
  pm2 delete weather-model-inference >/dev/null 2>&1 || true
  run_as_app pm2 delete weather-model-inference >/dev/null 2>&1 || true
  rm -rf -- \
    "${VENV}" \
    "${ML_ROOT}/build" \
    "${ML_ROOT}/dist" \
    "${ML_ROOT}/.eggs" \
    "${ML_ROOT}/zbaa_tmax.egg-info" \
    "${ML_ROOT}/src/zbaa_tmax.egg-info"
fi

mkdir -p "${ML_ROOT}"
if [[ -d "${VENV}" ]]; then
  chown -R "${APP_USER}:${APP_USER}" "${VENV}"
fi
run_as_app python3 -m venv "${VENV}"
run_as_app "${VENV}/bin/python" -m pip install --upgrade pip setuptools wheel

# Explicit CPU index prevents the Linux server from pulling CUDA runtime wheels.
run_as_app "${VENV}/bin/pip" install \
  --index-url https://download.pytorch.org/whl/cpu \
  --extra-index-url https://pypi.org/simple \
  "torch==2.8.0"
run_as_app "${VENV}/bin/pip" install -r "${ML_ROOT}/requirements-production.txt"

# A previous root-owned install may have left setuptools build products in the
# repository. Hand only those generated directories back to the app user.
for generated_dir in "${ML_ROOT}/build" "${ML_ROOT}/zbaa_tmax.egg-info" "${ML_ROOT}/src/zbaa_tmax.egg-info"; do
  if [[ -d "${generated_dir}" ]]; then
    chown -R "${APP_USER}:${APP_USER}" "${generated_dir}"
  fi
done
run_as_app "${VENV}/bin/pip" install --no-deps --no-build-isolation --editable "${ML_ROOT}"

cd "${NEXT_ROOT}"

# The existing Next.js application is already deployed. This feature adds no
# Node dependency, so do not run npm install/rebuild or disturb the web service.
if [[ ! -x "${NEXT_ROOT}/node_modules/.bin/tsx" ]]; then
  echo "Existing Next.js dependencies are missing: ${NEXT_ROOT}/node_modules/.bin/tsx"
  echo "Deploy the existing Next.js application first; this script will not replace its node_modules."
  exit 1
fi
run_as_app node -e "require('better-sqlite3'); console.log('existing better-sqlite3: OK')"

run_as_app "${VENV}/bin/python" - <<'PY'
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
chown -R "${APP_USER}:${APP_USER}" /var/log/poly-lite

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
systemctl enable poly-lite-weather-model-api.service
systemctl restart poly-lite-weather-model-api.service

cd "${NEXT_ROOT}"
# Clean up the legacy root-owned instance created by an earlier installer,
# then keep the Worker in the same PM2 account as the existing Next.js app.
if [[ "${APP_USER}" != "root" ]]; then
  pm2 delete weather-model-inference >/dev/null 2>&1 || true
  pm2 save --force >/dev/null 2>&1 || true
fi
run_as_app pm2 delete weather-model-inference >/dev/null 2>&1 || true
run_as_app pm2 start ecosystem.config.js --only weather-model-inference --update-env
run_as_app pm2 save
pm2 startup systemd -u "${APP_USER}" --hp "${APP_HOME}" >/dev/null

echo "Production environment and services installed."
echo "Python API: poly-lite-weather-model-api.service"
echo "Next worker: weather-model-inference (PM2 user=${APP_USER})"
