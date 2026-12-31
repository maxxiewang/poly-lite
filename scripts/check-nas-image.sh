#!/usr/bin/env bash
# Smoke-test the actual PM2 runtime without running a business script.
set -euo pipefail
image="${1:?image required}"
fixture="$(mktemp -d)"
container=""
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null || true; fi
  rm -rf "$fixture"
}
trap cleanup EXIT
chmod 755 "$fixture"
for job in weather-dsh-worker weather-entry-worker weather-stop-loss-worker qweather-archive tomorrow-hourly-archive madis-archive sports-middle-live; do
  echo 'setInterval(() => {}, 60000)' > "$fixture/$job.ts"
done
cp next/scripts/nas-health.cjs "$fixture/"
container="$(docker run -d --network none --mount "type=bind,source=$fixture,target=/app/next/scripts,readonly" "$image" pm2-runtime ecosystem.nas.config.js)"
for i in {1..15}; do
  sleep 2
  if docker exec "$container" node scripts/nas-health.cjs; then
    sleep 5
    docker exec "$container" node scripts/nas-health.cjs
    exit 0
  fi
done
docker logs --tail 60 "$container"
exit 1
