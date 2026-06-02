import cron from 'node-cron'
import { schedulerRepository } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'
import { collectQWeatherNow, getQWeatherAirports } from '@/services/qweather-collector-service'
import { runWeatherCollectionTasks } from '@/services/weather-task-runner'

let running = false

async function runScheduledCollect() {
  if (running) return
  running = true
  const start = Date.now()
  try {
    const airports = getQWeatherAirports()
    if (airports.length === 0) {
      console.log('[QWEATHER-SCHEDULER] 没有启用的机场，跳过')
    } else {
      console.log(`[QWEATHER-SCHEDULER] 开始采集: ${airports.map((a) => a.city_key).join(', ')}`)
      for (const airport of airports) {
        await collectQWeatherNow(airport)
      }
    }
    const taskSummary = await runWeatherCollectionTasks()
    const duration = Date.now() - start
    schedulerRepository.addLog('auto_collect', 'success', `天气采集完成: qweather ${airports.length}个城市, tasks ${taskSummary.success}/${taskSummary.due}`, {
      duration_ms: duration,
      qweather_count: airports.length,
      task_summary: taskSummary,
    })
    checkpoint()
  } catch (e: any) {
    schedulerRepository.addLog('auto_collect', 'error', `天气采集异常: ${e?.message || String(e)}`)
    checkpoint()
  } finally {
    running = false
  }
}

schedulerRepository.ensureTables()
schedulerRepository.updateStatus('auto_collect', true)
console.log('[WEATHER-SCHEDULER] started, cron: */5 * * * * (Asia/Shanghai)')

cron.schedule('*/5 * * * *', runScheduledCollect, { timezone: 'Asia/Shanghai' })
runScheduledCollect()

const shutdown = () => {
  schedulerRepository.updateStatus('auto_collect', false)
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
