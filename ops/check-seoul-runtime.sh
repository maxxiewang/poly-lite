#!/usr/bin/env bash
set -euo pipefail

APP_ROOT="${POLY_LITE_APP_ROOT:-/var/www/next-app/poly-lite}"
PYTHON="${APP_ROOT}/ml/.venv-production/bin/python"
REGISTRY="${APP_ROOT}/ml/configs/inference_registry.local.json"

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

"${PYTHON}" - <<'PY'
import lightgbm
import numpy
import pandas
import torch

assert not torch.cuda.is_available(), "CPU inference host unexpectedly sees CUDA"
print("Python inference imports: OK")
PY

"${PYTHON}" -m zbaa_tmax.inference_server \
  --registry "${REGISTRY}" \
  --host 127.0.0.1 \
  --port 18081 >/tmp/poly-lite-inference-check.log 2>&1 &
server_pid=$!
trap 'kill "${server_pid}" >/dev/null 2>&1 || true' EXIT

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:18081/healthz >/dev/null; then
    echo "Inference HTTP health check: OK"
    echo "Runtime check passed"
    exit 0
  fi
  sleep 1
done

echo "Inference HTTP health check failed"
cat /tmp/poly-lite-inference-check.log
exit 1
