#!/usr/bin/env bash
set -euo pipefail
APP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
# Avoid npm startup banners on the JSON-RPC stdout stream. Do not load .env.production.
exec node --import tsx "$APP_DIR/scripts/weather-mcp.ts"
