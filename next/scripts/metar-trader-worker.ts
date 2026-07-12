import { executeMetarFakCandidate } from '@/services/metar-trader/metar-fak-executor'
import { MetarMarketFeed } from '@/services/metar-trader/metar-market-feed'
import { MetarPollingWorker } from '@/services/metar-trader/metar-polling-worker'
import { metarTraderService } from '@/services/metar-trader/metar-trader-service'
import { metarTraderRepository } from '@/database/repositories/metar-trader-repository'
import { SkyviewerFastMetarSource, isSkyviewerChinaIcao } from '@/services/metar-trader/skyviewer-fast-metar-source'

const enabled = ['1', 'true', 'yes', 'on'].includes(process.env.WEATHER_SHADOW_METAR_POLL_ENABLED?.trim().toLowerCase() ?? '')
const feed = new MetarMarketFeed(
  (error) => metarTraderService.setError(error),
  (marketFeed) => metarTraderService.updateDetails({ marketFeed: { ...marketFeed, snapshotCount: feed.getSnapshots().length } }),
)
let skyviewer: SkyviewerFastMetarSource | null = null
let worker!: MetarPollingWorker
function skyviewerIcaos() {
  return feed.getSnapshots().map((snapshot) => snapshot.city.airportCode ?? '').filter(isSkyviewerChinaIcao)
}
worker = new MetarPollingWorker({
  getMarketSnapshots: () => feed.getSnapshots(),
  shouldPollStation: (city) => !isSkyviewerChinaIcao(city.airportCode) || !skyviewer?.connected || !worker.hasDailyBaseline(city),
  isReportWindowCompleted: (input) => metarTraderRepository.isReportWindowCompleted(input.stationIcao, input.localDate, input.reportMinute),
  onReportWindowCompleted: (input) => metarTraderRepository.completeReportWindow(input),
  onError: (error) => metarTraderService.setError(error.message),
  onStatus: (status) => metarTraderService.updateDetails({ polling: status }),
  onCandidates: async (candidates) => {
    for (const { city, candidate } of candidates) {
      await executeMetarFakCandidate({ cityId: city.dbId ?? city.id, cityName: city.nameEn, candidate, getCurrentNoAsk: (assetId) => feed.getNoBestAsk(assetId) })
    }
  },
})
skyviewer = new SkyviewerFastMetarSource({
  apiKey: process.env.SKYVIEWER_API_KEY,
  appName: process.env.SKYVIEWER_APP_NAME,
  onObservations: async (rows) => {
    const freshRows: typeof rows[number][] = []
    for (const row of rows) {
      const recorded = metarTraderRepository.recordSourceEvent({ source: 'skyviewer', icao: row.icao, observedAt: row.observedAt, arrivedAt: row.receivedAt, rawMetar: row.raw, dedupeKey: row.dedupeKey })
      if (recorded) freshRows.push(row)
    }
    const result = await worker.ingestRealtimeObservations(freshRows)
    const detail = `received=${result.received}; evaluated=${result.evaluated}; candidates=${result.candidates}; missing_market=${result.ignored.missingMarket}; missing_baseline=${result.ignored.missingBaseline}; outside_window=${result.ignored.outsideWindow}; completed_window=${result.ignored.completedWindow}`
    for (const outcome of result.outcomes) metarTraderRepository.updateSourceEventConsumption(outcome.dedupeKey, outcome.status, `${outcome.detail}; ${detail}`)
    metarTraderService.updateDetails({ skyviewerConsumption: { lastConsumedAt: new Date().toISOString(), ...result } })
  },
  onStatus: (status) => metarTraderService.updateDetails({ skyviewer: status }),
})

async function start() {
  metarTraderService.start()
  if (!enabled) { metarTraderService.updateDetails({ pollingDisabledByConfig: true }); return }
  await feed.start()
  worker.start()
  const icaos = skyviewerIcaos()
  try { await worker.primeStations(icaos) } catch (error) { metarTraderService.setError(`Skyviewer 基线初始化失败：${error instanceof Error ? error.message : String(error)}`) }
  await skyviewer!.start(icaos)
}

function shutdown() { worker.stop(); skyviewer?.stop(); feed.stop(); metarTraderService.stop(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
void start().catch((error) => { metarTraderService.setError(error instanceof Error ? error.stack || error.message : String(error)); process.exitCode = 1 })
