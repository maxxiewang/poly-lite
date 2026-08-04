#!/usr/bin/env bash
set -euo pipefail

APP_ROOT="${POLY_LITE_APP_ROOT:-/var/www/next-app/poly-lite}"
PYTHON="${APP_ROOT}/ml/.venv-production/bin/python"
REGISTRY="${APP_ROOT}/ml/configs/inference_registry.local.json"
APP_USER="${POLY_LITE_APP_USER:-ubuntu}"
APP_HOME="$(getent passwd "${APP_USER}" | cut -d: -f6)"

run_as_app() {
  if [[ "${APP_USER}" == "root" ]]; then
    env HOME="${APP_HOME}" "$@"
  else
    runuser -u "${APP_USER}" -- env HOME="${APP_HOME}" "$@"
  fi
}

fail=0
for command in node npm pm2 sqlite3; do
  if ! command -v "${command}" >/dev/null 2>&1; then
    echo "MISSING command: ${command}"
    fail=1
  fi
done

if [[ ! -x "${PYTHON}" ]]; then
  echo "MISSING Python runtime: ${PYTHON}"
  fail=1
fi
if [[ ! -f "${REGISTRY}" ]]; then
  echo "MISSING model registry: ${REGISTRY}"
  fail=1
fi

if [[ "${fail}" -ne 0 ]]; then
  exit 1
fi

run_as_app "${PYTHON}" - <<'PY'
import lightgbm
import numpy
import pandas
import torch

assert not torch.cuda.is_available(), "CPU inference host unexpectedly sees CUDA"
print("Python inference imports: OK")
PY

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8081/healthz >/dev/null; then
    echo "Inference HTTP health check: OK"
    break
  fi
  sleep 1
done

if ! curl -fsS http://127.0.0.1:8081/healthz >/dev/null; then
  echo "Inference HTTP health check failed"
  systemctl status poly-lite-weather-model-api.service --no-pager || true
  exit 1
fi

if ! systemctl is-active --quiet poly-lite-weather-model-api.service; then
  echo "Python inference systemd service is not active"
  exit 1
fi
echo "Python systemd service: OK"

service_user="$(systemctl show poly-lite-weather-model-api.service --property=User --value)"
if [[ "${service_user}" != "${APP_USER}" ]]; then
  echo "Python service user mismatch: expected=${APP_USER} actual=${service_user}"
  exit 1
fi
if [[ "$(stat -c '%U' "${APP_ROOT}/ml/.venv-production")" != "${APP_USER}" ]]; then
  echo "Python virtual environment is not owned by ${APP_USER}"
  exit 1
fi
echo "Python ownership (${APP_USER}): OK"

if [[ "${APP_USER}" != "root" ]] && pgrep -u root -af 'weather-model-inference-worker|npm run weather-model-inference' >/dev/null; then
  echo "A duplicate root-owned weather-model-inference Worker still exists"
  exit 1
fi

if ! run_as_app pm2 describe weather-model-inference 2>/dev/null | grep -q 'online'; then
  echo "Next inference worker is not online"
  run_as_app pm2 describe weather-model-inference || true
  exit 1
fi
echo "Next inference worker: OK"

DB_PATH="${APP_ROOT}/poly_data.db"
for _ in $(seq 1 180); do
  if [[ -f "${DB_PATH}" ]] && sqlite3 "${DB_PATH}" \
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='weather_model_inferences';" \
    | grep -q 1; then
    echo "SQLite inference tables: OK"
    row_count="$(sqlite3 "${DB_PATH}" 'SELECT COUNT(*) FROM weather_model_inferences;')"
    echo "Persisted inference rows: ${row_count}"
    if [[ "${row_count}" -gt 0 ]]; then
      sqlite3 -header -column "${DB_PATH}" \
        "SELECT station_icao, trigger_type, status, ROUND(predicted_tmax_c, 3) AS predicted_tmax_c, created_at FROM weather_model_inferences ORDER BY id DESC LIMIT 1;"
      echo "End-to-end runtime check passed"
      exit 0
    fi
  fi
  sleep 1
done

echo "Worker is running, but no inference row was persisted within 180 seconds."
echo "Recent worker logs:"
run_as_app pm2 logs weather-model-inference --lines 50 --nostream || true
exit 1
