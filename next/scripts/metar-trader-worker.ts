import { executeMetarFakCandidate } from '@/services/metar-trader/metar-fak-executor'
import { MetarMarketFeed } from '@/services/metar-trader/metar-market-feed'
import { MetarPollingWorker } from '@/services/metar-trader/metar-polling-worker'
import { metarTraderService } from '@/services/metar-trader/metar-trader-service'
import { metarTraderRepository } from '@/database/repositories/metar-trader-repository'

const enabled = ['1', 'true', 'yes', 'on'].includes(process.env.WEATHER_SHADOW_METAR_POLL_ENABLED?.trim().toLowerCase() ?? '')
const feed = new MetarMarketFeed((error) => metarTraderService.setError(error))
const worker = new MetarPollingWorker({
  getMarketSnapshots: () => feed.getSnapshots(),
  isReportWindowCompleted: (input) => metarTraderRepository.isReportWindowCompleted(input.stationIcao, input.localDate, input.reportMinute),
  onReportWindowCompleted: (input) => metarTraderRepository.completeReportWindow(input),
  onError: (error) => metarTraderService.setError(error.message),
  onStatus: (status) => metarTraderService.updateDetails({ polling: status, marketFeed: { snapshotCount: feed.getSnapshots().length } }),
  onCandidates: async (candidates) => {
    for (const { city, candidate } of candidates) {
      await executeMetarFakCandidate({ cityId: city.dbId ?? city.id, cityName: city.nameEn, candidate, getCurrentNoAsk: (assetId) => feed.getNoBestAsk(assetId) })
    }
  },
})

async function start() {
  metarTraderService.start()
  if (!enabled) { metarTraderService.updateDetails({ pollingDisabledByConfig: true }); return }
  await feed.start()
  worker.start()
}

function shutdown() { worker.stop(); feed.stop(); metarTraderService.stop(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
void start().catch((error) => { metarTraderService.setError(error instanceof Error ? error.stack || error.message : String(error)); process.exitCode = 1 })
