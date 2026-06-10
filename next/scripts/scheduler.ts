import cron from 'node-cron'
import { schedulerRepository } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'
import { collectQWeatherHourly24hBatch, collectQWeatherNow, getQWeatherAirports } from '@/services/qweather-collector-service'
import { collectSeniverseHourly24hBatch, getSeniverseAirports } from '@/services/seniverse-collector-service'
import { runWeatherCollectionTasks } from '@/services/weather-task-runner'
import { collectAmscRunwaySnapshot } from '@/services/amsc-runway-collector-service'

let running = false
let taskRunning = false
let amscRunwayRunning = false
let lastQWeatherHourlyForecastRunAt = 0
let lastSeniverseHourlyForecastRunAt = 0

const QWEATHER_HOURLY_FORECAST_INTERVAL_MS = 30 * 60 * 1000
const SENIVERSE_HOURLY_FORECAST_INTERVAL_MS = 20 * 60 * 1000
const WEATHER_ACTIVE_START_MINUTE = 6 * 60 + 20
const WEATHER_ACTIVE_END_MINUTE = 19 * 60
const WEATHER_ACTIVE_WINDOW_LABEL = '06:20-19:00 Asia/Shanghai'
const AMSC_RUNWAY_ACTIVE_START_MINUTE = 7 * 60
const AMSC_RUNWAY_ACTIVE_END_MINUTE = 19 * 60
const AMSC_RUNWAY_ACTIVE_WINDOW_LABEL = '07:00-19:00 Asia/Shanghai'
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

function formatShanghaiTime(date = new Date()) {
  const parts = shanghaiTimeFormatter.formatToParts(date)
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00'
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00'
  return `${hour}:${minute}`
}

function isWeatherCollectionWindowOpen(date = new Date()) {
  const minuteOfDay = getShanghaiMinuteOfDay(date)
  return minuteOfDay >= WEATHER_ACTIVE_START_MINUTE && minuteOfDay < WEATHER_ACTIVE_END_MINUTE
}

function isAmscRunwayCollectionWindowOpen(date = new Date()) {
  const minuteOfDay = getShanghaiMinuteOfDay(date)
  return minuteOfDay >= AMSC_RUNWAY_ACTIVE_START_MINUTE && minuteOfDay < AMSC_RUNWAY_ACTIVE_END_MINUTE
}

async function runScheduledCollect() {
  if (running) return
  running = true
  const start = Date.now()
  const runStartedAt = new Date(start)
  const weatherWindowOpen = isWeatherCollectionWindowOpen(runStartedAt)
  const qweatherHourlyForecastDue =
    weatherWindowOpen && start - lastQWeatherHourlyForecastRunAt >= QWEATHER_HOURLY_FORECAST_INTERVAL_MS
  const seniverseHourlyForecastDue =
    weatherWindowOpen && start - lastSeniverseHourlyForecastRunAt >= SENIVERSE_HOURLY_FORECAST_INTERVAL_MS
  if (qweatherHourlyForecastDue) {
    lastQWeatherHourlyForecastRunAt = start
  }
  if (seniverseHourlyForecastDue) {
    lastSeniverseHourlyForecastRunAt = start
  }

  try {
    const qweatherAirports = weatherWindowOpen ? getQWeatherAirports() : []
    const seniverseAirports = weatherWindowOpen ? getSeniverseAirports() : []
    let qweatherHourlyForecastSummary: Awaited<ReturnType<typeof collectQWeatherHourly24hBatch>> | null = null
    let seniverseHourlyForecastSummary: Awaited<ReturnType<typeof collectSeniverseHourly24hBatch>> | null = null
    console.log('[WEATHER-SCHEDULER] tick', {
      startedAtUtc: runStartedAt.toISOString(),
      shanghaiTime: formatShanghaiTime(runStartedAt),
      weatherWindowOpen,
      weatherActiveWindow: WEATHER_ACTIVE_WINDOW_LABEL,
      qweatherHourlyForecastDue,
      qweatherCount: qweatherAirports.length,
      qweatherCities: qweatherAirports.map((airport) => airport.city_key),
      seniverseHourlyForecastDue,
      seniverseCount: seniverseAirports.length,
    })
    if (!weatherWindowOpen) {
      console.log(`[WEATHER-SCHEDULER] 当前不在采集窗口 ${WEATHER_ACTIVE_WINDOW_LABEL}，跳过和风/心知 API`)
    } else {
      if (qweatherAirports.length === 0) {
        console.log('[QWEATHER-SCHEDULER] 没有启用的机场，跳过')
      } else {
        console.log(`[QWEATHER-SCHEDULER] 开始采集: ${qweatherAirports.map((a) => a.city_key).join(', ')}`)
        for (const airport of qweatherAirports) {
          const result = await collectQWeatherNow(airport)
          if (!result.success) {
            schedulerRepository.addLog('auto_collect', 'error', `和风实况采集失败: ${result.city_key} ${result.error ?? ''}`)
          }
        }
      }

      if (qweatherHourlyForecastDue && qweatherAirports.length > 0) {
        console.log(`[QWEATHER-24H-SCHEDULER] 开始采集: ${qweatherAirports.map((a) => a.city_key).join(', ')}`)
        qweatherHourlyForecastSummary = await collectQWeatherHourly24hBatch(qweatherAirports, new Date(start))
      }

      if (seniverseHourlyForecastDue) {
        if (seniverseAirports.length === 0) {
          console.log('[SENIVERSE-24H-SCHEDULER] 没有启用的机场，跳过')
        } else {
          console.log(`[SENIVERSE-24H-SCHEDULER] 开始采集: ${seniverseAirports.map((a) => a.city_key).join(', ')}`)
          seniverseHourlyForecastSummary = await collectSeniverseHourly24hBatch(seniverseAirports, new Date(start))
        }
      }
    }
    const duration = Date.now() - start
    const weatherMessage = weatherWindowOpen
      ? `qweather ${qweatherAirports.length}个城市, qweather24h ${qweatherHourlyForecastSummary?.success ?? 0}/${qweatherHourlyForecastSummary?.total ?? 0}, seniverse ${seniverseAirports.length}个城市, seniverse24h ${seniverseHourlyForecastSummary?.success ?? 0}/${seniverseHourlyForecastSummary?.total ?? 0}`
      : `天气API窗口关闭 ${WEATHER_ACTIVE_WINDOW_LABEL}`
    schedulerRepository.addLog('auto_collect', 'success', `天气采集完成: ${weatherMessage}`, {
      duration_ms: duration,
      weather_window_open: weatherWindowOpen,
      weather_active_window: WEATHER_ACTIVE_WINDOW_LABEL,
      qweather_count: qweatherAirports.length,
      qweather_hourly_24h_due: qweatherHourlyForecastDue,
      qweather_hourly_24h_summary: qweatherHourlyForecastSummary,
      seniverse_count: seniverseAirports.length,
      seniverse_hourly_24h_due: seniverseHourlyForecastDue,
      seniverse_hourly_24h_summary: seniverseHourlyForecastSummary,
    })
    checkpoint()
  } catch (e: any) {
    console.error('[WEATHER-SCHEDULER] failed', e)
    schedulerRepository.addLog('auto_collect', 'error', `天气采集异常: ${e?.message || String(e)}`)
    checkpoint()
  } finally {
    running = false
  }
}

async function runScheduledCollectionTasks() {
  if (taskRunning) return
  taskRunning = true
  const start = Date.now()
  try {
    const taskSummary = await runWeatherCollectionTasks()
    if (taskSummary.total) {
      schedulerRepository.addLog('auto_collect', 'success', `扩展天气任务完成: ${taskSummary.success}/${taskSummary.due}`, {
        duration_ms: Date.now() - start,
        task_summary: taskSummary,
      })
      checkpoint()
    }
  } catch (e: any) {
    schedulerRepository.addLog('auto_collect', 'error', `扩展天气任务异常: ${e?.message || String(e)}`)
    checkpoint()
  } finally {
    taskRunning = false
  }
}

async function runScheduledAmscRunwaySnapshot() {
  if (amscRunwayRunning) return
  const startedAt = new Date()
  if (!isAmscRunwayCollectionWindowOpen(startedAt)) return
  amscRunwayRunning = true
  const start = Date.now()
  try {
    const summary = await collectAmscRunwaySnapshot()
    if (!summary.success) {
      schedulerRepository.addLog('auto_collect', 'error', `AMSC跑道观测异常: ${summary.error || 'unknown error'}`, {
        duration_ms: Date.now() - start,
        amsc_runway_active_window: AMSC_RUNWAY_ACTIVE_WINDOW_LABEL,
        amsc_runway_summary: summary,
      })
      checkpoint()
      return
    }

    if (summary.observationRowsInserted > 0 || summary.pointRowsInserted > 0) {
      schedulerRepository.addLog(
        'auto_collect',
        'success',
        `AMSC跑道观测入库: obs ${summary.observationRowsInserted}/${summary.observations}, points ${summary.pointRowsInserted}`,
        {
          duration_ms: Date.now() - start,
          amsc_runway_active_window: AMSC_RUNWAY_ACTIVE_WINDOW_LABEL,
          amsc_runway_summary: summary,
        },
      )
      checkpoint()
    }
  } catch (e: any) {
    schedulerRepository.addLog('auto_collect', 'error', `AMSC跑道观测异常: ${e?.message || String(e)}`)
    checkpoint()
  } finally {
    amscRunwayRunning = false
  }
}

schedulerRepository.ensureTables()
schedulerRepository.updateStatus('auto_collect', true)
console.log('[WEATHER-SCHEDULER] started, cron: */15 * * * * (Asia/Shanghai)')
console.log('[WEATHER-TASK-SCHEDULER] started, cron: * * * * * (Asia/Shanghai)')
console.log('[AMSC-RUNWAY-SCHEDULER] started, cron: */30 * * * * * (Asia/Shanghai)')

cron.schedule('*/15 * * * *', runScheduledCollect, { timezone: 'Asia/Shanghai' })
cron.schedule('* * * * *', runScheduledCollectionTasks, { timezone: 'Asia/Shanghai' })
cron.schedule('*/30 * * * * *', runScheduledAmscRunwaySnapshot, { timezone: 'Asia/Shanghai' })
runScheduledCollect()
runScheduledCollectionTasks()
runScheduledAmscRunwaySnapshot()

const shutdown = () => {
  schedulerRepository.updateStatus('auto_collect', false)
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
