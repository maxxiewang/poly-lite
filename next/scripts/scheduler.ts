import cron from 'node-cron'
import { schedulerRepository } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'
import { collectQWeatherHourly24hBatch, collectQWeatherNow, getQWeatherAirports } from '@/services/qweather-collector-service'
import { runWeatherCollectionTasks } from '@/services/weather-task-runner'

let running = false
let lastHourlyForecastRunAt = 0

const HOURLY_FORECAST_INTERVAL_MS = 30 * 60 * 1000
const QWEATHER_ACTIVE_START_MINUTE = 6 * 60 + 30
const QWEATHER_ACTIVE_END_MINUTE = 19 * 60
const shanghaiTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function getShanghaiMinuteOfDay(date = new Date()) {
  const parts = shanghaiTimeFormatter.formatToParts(date)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0')
  return hour * 60 + minute
}

function isQWeatherCollectionWindowOpen(date = new Date()) {
  const minuteOfDay = getShanghaiMinuteOfDay(date)
  return minuteOfDay >= QWEATHER_ACTIVE_START_MINUTE && minuteOfDay < QWEATHER_ACTIVE_END_MINUTE
}

async function runScheduledCollect() {
  if (running) return
  running = true
  const start = Date.now()
  const runStartedAt = new Date(start)
  const qweatherWindowOpen = isQWeatherCollectionWindowOpen(runStartedAt)
  const hourlyForecastDue = qweatherWindowOpen && start - lastHourlyForecastRunAt >= HOURLY_FORECAST_INTERVAL_MS
  if (hourlyForecastDue) {
    lastHourlyForecastRunAt = start
  }

  try {
    const airports = qweatherWindowOpen ? getQWeatherAirports() : []
    let hourlyForecastSummary: Awaited<ReturnType<typeof collectQWeatherHourly24hBatch>> | null = null
    if (!qweatherWindowOpen) {
      console.log('[QWEATHER-SCHEDULER] 当前不在采集窗口 06:30-19:00 Asia/Shanghai，跳过和风 API')
    } else if (airports.length === 0) {
      console.log('[QWEATHER-SCHEDULER] 没有启用的机场，跳过')
    } else {
      console.log(`[QWEATHER-SCHEDULER] 开始采集: ${airports.map((a) => a.city_key).join(', ')}`)
      for (const airport of airports) {
        await collectQWeatherNow(airport)
      }

      if (hourlyForecastDue) {
        console.log(`[QWEATHER-24H-SCHEDULER] 开始采集: ${airports.map((a) => a.city_key).join(', ')}`)
        hourlyForecastSummary = await collectQWeatherHourly24hBatch(airports, new Date(start))
      }
    }
    const taskSummary = await runWeatherCollectionTasks()
    const duration = Date.now() - start
    const qweatherMessage = qweatherWindowOpen
      ? `qweather ${airports.length}个城市, hourly24h ${hourlyForecastSummary?.success ?? 0}/${hourlyForecastSummary?.total ?? 0}`
      : 'qweather 窗口关闭 06:30-19:00'
    schedulerRepository.addLog('auto_collect', 'success', `天气采集完成: ${qweatherMessage}, tasks ${taskSummary.success}/${taskSummary.due}`, {
      duration_ms: duration,
      qweather_window_open: qweatherWindowOpen,
      qweather_active_window: '06:30-19:00 Asia/Shanghai',
      qweather_count: airports.length,
      qweather_hourly_24h_due: hourlyForecastDue,
      qweather_hourly_24h_summary: hourlyForecastSummary,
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
