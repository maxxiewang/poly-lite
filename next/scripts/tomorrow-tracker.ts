import { checkpoint } from '@/database/db'
import { runDueTomorrowForecasts } from '@/services/tomorrow-forecast-service'

async function main() {
  const result = await runDueTomorrowForecasts()
  checkpoint()

  const failed = result.results.filter((item) => !item.success)
  console.log(
    `[TOMORROW-TRACKER] checked=${result.checkedAtUtc} due=${result.due} success=${result.results.length - failed.length} failed=${failed.length}`,
  )

  for (const item of result.results) {
    if (item.success) {
      console.log(`[TOMORROW-TRACKER] city=${item.cityId} ok run=${item.runId ?? '-'}`)
    } else {
      console.log(`[TOMORROW-TRACKER] city=${item.cityId} fail ${item.error}`)
    }
  }
}

main().catch((error) => {
  console.error('[TOMORROW-TRACKER] fatal', error)
  process.exit(1)
})
