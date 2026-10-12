#!/usr/bin/env bash
set -euo pipefail
APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
exec node --import tsx "$APP_DIR/scripts/nwp-watch-mcp.ts"
