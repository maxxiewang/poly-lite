#!/usr/bin/env bash
set -euo pipefail

APP_ROOT="${POLY_LITE_APP_ROOT:-/var/www/next-app/poly-lite}"
ML_ROOT="${APP_ROOT}/ml"
NEXT_ROOT="${APP_ROOT}/next"
VENV="${ML_ROOT}/.venv-production"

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
npm ci
npm rebuild better-sqlite3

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

echo "Production inference dependencies installed in ${VENV}"
