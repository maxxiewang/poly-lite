#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

remove_path() {
  local path="$1"
  if [[ -e "$path" || -L "$path" ]]; then
    echo "delete $path"
    rm -rf "$path"
  else
    echo "skip   $path"
  fi
}

paths=(
  # Legacy sports/smart-money API routes.
  "next/app/api/events"
  "next/app/api/profiles"
  "next/app/api/smart-money"

  # Legacy sports analysis agent code. Keep next/agent/config.ts because
  # weather-analysis LLM services still import it.
  "next/agent/analyzer"
  "next/agent/data"
  "next/agent/llm"
  "next/agent/notify"
  "next/agent/utils"
  "next/agent/prompts.ts"
  "next/agent/schemas.ts"

  # Legacy sports/smart-money services.
  "next/services/api-client.ts"
  "next/services/event-time-enricher.ts"
  "next/services/polymarket-analytics.ts"
  "next/services/polymarket-gamma.ts"
  "next/services/smart-money-service.ts"
  "next/services/tennis-time-corrector.ts"
  "next/services/user-collector.ts"

  # Legacy sports/smart-money repositories.
  "next/database/repositories/event-info-repository.ts"
  "next/database/repositories/event-repository.ts"
  "next/database/repositories/monitor-config-repository.ts"
  "next/database/repositories/position-repository.ts"
  "next/database/repositories/smart-money-address-repository.ts"
  "next/database/repositories/smart-money-position-repository.ts"
  "next/database/repositories/user-profile-repository.ts"
  "next/database/repositories/user-sports-profile-repository.ts"
  "next/database/repositories/user-weather-profile-repository.ts"
  "next/database/repositories/wallet-monitor-repository.ts"

  # Legacy sports/smart-money scripts.
  "next/scripts/auto-collect.ts"
  "next/scripts/event-sync.ts"
  "next/scripts/fix-arbitrage-users.ts"
  "next/scripts/init-smart-money-table.ts"
  "next/scripts/profile-refresh.ts"
  "next/scripts/refresh-arbitrage.ts"
  "next/scripts/refresh-pnl.ts"
  "next/scripts/refresh-smart-score.ts"
  "next/scripts/update-last-event-time.ts"
  "next/scripts/update-smart-levels.ts"

  # Legacy helpers only referenced by the deleted code.
  "next/utils/arbitrage-detector.ts"
  "next/utils/direction-parser.ts"
  "next/utils/formatters.ts"
  "next/utils/sports-trader-analyzer.ts"
  "next/utils/weather-trader-analyzer.ts"

  # Local build/cache/noise files.
  "next/.DS_Store"
  "next/components/.DS_Store"
  "next/tsconfig.tsbuildinfo"
  "next/services/beijin.txt"

  # Empty directories left by prior frontend/API cleanup. They are not tracked
  # by Git, but removing them keeps local file discovery clear for agents.
  "next/app/api/signals-refresh"
  "next/app/api/weather-market/top-markets"
  "next/app/api/weather/all"
  "next/app/api/weather/cities"
  "next/app/api/weather/efhk"
  "next/app/api/weather/eglc"
  "next/app/api/weather/fact"
  "next/app/api/weather/fetch-control"
  "next/app/api/weather/scheduler"
  "next/app/api/weather/tomorrow-realtime"
  "next/app/m/event"
  "next/app/m/monitor"
  "next/app/m/profiles"
  "next/app/m/weather-scraper"
  "next/app/m/weatherlist"
  "next/app/weather-scraper"
)

for path in "${paths[@]}"; do
  remove_path "$path"
done

echo "done"
