import { MetarMarketFeed } from '@/services/metar-trader/metar-market-feed'
import { WeatherPositionFuseWorker } from '@/services/weather-position-fuse/weather-position-fuse-worker'
import { weatherPositionFuseService } from '@/services/weather-position-fuse/weather-position-fuse-service'

const enabled = ['1', 'true', 'yes', 'on'].includes(process.env.WEATHER_POSITION_FUSE_ENABLED?.trim().toLowerCase() ?? '')
const feed = new MetarMarketFeed(
  (error) => weatherPositionFuseService.setError(error),
  (marketFeed) => weatherPositionFuseService.updateDetails({ marketFeed: { ...marketFeed, snapshotCount: feed.getSnapshots().length } }),
)
const worker = new WeatherPositionFuseWorker({
  getMarketSnapshots: () => feed.getSnapshots(),
  getMarketQuote: (assetId) => feed.getQuote(assetId),
  pollIntervalMs: Number(process.env.WEATHER_POSITION_FUSE_POLL_INTERVAL_MS ?? 60_000),
  maxObservationAgeMs: Number(process.env.WEATHER_POSITION_FUSE_MAX_METAR_AGE_MS ?? 4 * 60 * 60_000),
  onError: (error) => weatherPositionFuseService.setError(error.message),
  onStatus: (status) => weatherPositionFuseService.updateDetails({ polling: status }),
})

async function start() {
  weatherPositionFuseService.start()
  weatherPositionFuseService.updateDetails({
    workerEnabledByConfig: enabled,
    realOrderEnabled: ['1', 'true', 'yes', 'on'].includes(process.env.WEATHER_POSITION_FUSE_REAL_ORDER_ENABLED?.trim().toLowerCase() ?? ''),
  })
  if (!enabled) return
  await feed.start()
  worker.start()
}

function shutdown() {
  worker.stop()
  feed.stop()
  weatherPositionFuseService.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
void start().catch((error) => {
  weatherPositionFuseService.setError(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
