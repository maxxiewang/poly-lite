import cron from 'node-cron'
import { schedulerRepository } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'
import { collectGeovisData, getGeovisAirports } from '@/services/geovis-collector-service'

let running = false

async function runGeovisCollect() {
  if (running) return
  running = true
  const start = Date.now()
  try {
    const airports = getGeovisAirports()
    if (airports.length === 0) {
      console.log('[GEOVIS-SCHEDULER] 没有启用的机场，跳过')
      return
    }
    console.log(`[GEOVIS-SCHEDULER] 开始采集: ${airports.map((a) => a.city_key).join(', ')}`)
    for (const airport of airports) {
      await collectGeovisData(airport.city_key, airport.geovis_area_code)
    }
    const duration = Date.now() - start
    schedulerRepository.addLog('auto_collect', 'success', `geovis采集完成: ${airports.length}个城市`, { duration_ms: duration })
    checkpoint()
  } catch (e: any) {
    schedulerRepository.addLog('auto_collect', 'error', `geovis采集异常: ${e?.message || String(e)}`)
    checkpoint()
  } finally {
    running = false
  }
}

schedulerRepository.ensureTables()
schedulerRepository.updateStatus('auto_collect', true)
console.log('[GEOVIS-SCHEDULER] started, cron: */5 * * * * (Asia/Shanghai)')

cron.schedule('*/5 * * * *', runGeovisCollect, { timezone: 'Asia/Shanghai' })
runGeovisCollect()

const shutdown = () => {
  schedulerRepository.updateStatus('auto_collect', false)
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
