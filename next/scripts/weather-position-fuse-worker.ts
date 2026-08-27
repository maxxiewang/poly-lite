import { MetarMarketFeed } from '@/services/metar-trader/metar-market-feed'
import { logSqliteLock } from '@/database/db'
import { fetchCurrentNoPositions } from '@/services/weather-position-fuse/polymarket-position-client'
import { WeatherPositionFuseWorker } from '@/services/weather-position-fuse/weather-position-fuse-worker'
import { weatherPositionFuseService } from '@/services/weather-position-fuse/weather-position-fuse-service'
import { modelFuseReverseYesWorker } from '@/services/weather-position-fuse/model-fuse-reverse-yes-worker'
import { modelFuseReverseYesConfigFromEnv } from '@/services/weather-position-fuse/model-fuse-reverse-yes-registrar'

const enabled = ['1', 'true', 'yes', 'on'].includes(process.env.WEATHER_POSITION_FUSE_ENABLED?.trim().toLowerCase() ?? '')
const realOrderEnabled = ['1', 'true', 'yes', 'on'].includes(process.env.WEATHER_POSITION_FUSE_REAL_ORDER_ENABLED?.trim().toLowerCase() ?? '')
const reverseYesEnabled = modelFuseReverseYesConfigFromEnv().enabled
const wallet = (process.env.POLYMARKET_FUNDER_ADDRESS || process.env.POLYMARKET_WALLET_ADDRESS || '').trim()
const feed = new MetarMarketFeed(
  (error) => weatherPositionFuseService.setError(error),
  (marketFeed) => weatherPositionFuseService.updateDetails({ marketFeed: { ...marketFeed, snapshotCount: feed.getSnapshots().length } }),
)
const worker = new WeatherPositionFuseWorker({
  getMarketSnapshots: () => feed.getSnapshots(),
  getMarketQuote: (assetId) => feed.getQuote(assetId),
  getCurrentNoPositions: () => fetchCurrentNoPositions(wallet),
  pollIntervalMs: Number(process.env.WEATHER_POSITION_FUSE_POLL_INTERVAL_MS ?? 60_000),
  maxObservationAgeMs: Number(process.env.WEATHER_POSITION_FUSE_MAX_METAR_AGE_MS ?? 4 * 60 * 60_000),
  onError: (error) => {
    logSqliteLock('weather-position-fuse.tick', error)
    console.error('[WEATHER-POSITION-FUSE] worker operation failed', error)
    weatherPositionFuseService.setError(error.message)
  },
  onStatus: (status) => {
    weatherPositionFuseService.updateDetails({ polling: status })
    weatherPositionFuseService.setError(status.lastError)
  },
})

async function start() {
  weatherPositionFuseService.start({ workerEnabled: enabled, realOrderEnabled })
  if (!enabled) return
  await feed.start()
  if (reverseYesEnabled) modelFuseReverseYesWorker.start()
  worker.start()
}

function shutdown() {
  worker.stop()
  modelFuseReverseYesWorker.stop()
  feed.stop()
  weatherPositionFuseService.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
void start().catch((error) => {
  // A feed bootstrap failure means the scanner is not operational. Persist a
  // disabled state and let PM2 restart the process instead of leaving a live
  // heartbeat that falsely suggests weather monitoring is active.
  weatherPositionFuseService.stop()
  modelFuseReverseYesWorker.stop()
  logSqliteLock('weather-position-fuse.start', error)
  weatherPositionFuseService.setError(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
