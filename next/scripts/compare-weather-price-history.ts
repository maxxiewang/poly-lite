import { fetchClobPriceHistory, fetchDataApiPriceHistory, historicalWindow } from '../weather-entry/price-history'
import { FLOOR } from '../weather-entry/strategy'

async function main() {
  const [token, timestamp] = process.argv.slice(2)
  const end = timestamp === undefined ? Math.floor(Date.now() / 1000) : Number(timestamp)
  if (!token || !/^\d+$/.test(token) || !Number.isSafeInteger(end) || end <= 3962) {
    throw new Error('Usage: tsx scripts/compare-weather-price-history.ts <YES token ID> [Unix timestamp in seconds]')
  }
  const signal = AbortSignal.timeout(10_000)
  const [clob, dataApi] = await Promise.all([
    fetchClobPriceHistory(token, end, signal),
    fetchDataApiPriceHistory(token, end, signal),
  ])
  const at = end * 1000
  const fetchedAt = Date.now()
  const summarize = (points: typeof clob) => {
    const { samples, minimum, newestAt } = historicalWindow(points, at, fetchedAt)
    return { points: points.length, samples, minimum, newestAt, passes: samples === 60 && minimum !== null && minimum >= FLOOR }
  }
  const legacy = summarize(clob)
  const v2 = summarize(dataApi.points)
  console.log(JSON.stringify({
    token, end, floor: FLOOR, clob: legacy, dataApiV2: { ...v2, excludedExactPoints: dataApi.exactPoints },
    gateAgrees: legacy.passes === v2.passes,
  }, null, 2))
}

main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
