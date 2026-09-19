#!/usr/bin/env bash
set -euo pipefail
APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
# Load the production CLOB credentials and explicit risk controls. Environment
# variables already supplied by the process manager take precedence.
exec node --env-file="$APP_DIR/.env.production" --import tsx "$APP_DIR/scripts/trading-mcp.ts"
