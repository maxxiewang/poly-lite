import cron from 'node-cron'
import { schedulerRepository } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'
import { runWeatherCollectionTasks } from '@/services/weather-task-runner'
import { collectAmscRunwaySnapshot } from '@/services/amsc-runway-collector-service'

let taskRunning = false
let amscRunwayRunning = false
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

function isAmscRunwayCollectionWindowOpen(date = new Date()) {
  const minuteOfDay = getShanghaiMinuteOfDay(date)
  return minuteOfDay >= AMSC_RUNWAY_ACTIVE_START_MINUTE && minuteOfDay < AMSC_RUNWAY_ACTIVE_END_MINUTE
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
console.log('[WEATHER-TASK-SCHEDULER] started, cron: * * * * * (Asia/Shanghai)')
console.log('[AMSC-RUNWAY-SCHEDULER] started, cron: */30 * * * * * (Asia/Shanghai)')

cron.schedule('* * * * *', runScheduledCollectionTasks, { timezone: 'Asia/Shanghai' })
cron.schedule('*/30 * * * * *', runScheduledAmscRunwaySnapshot, { timezone: 'Asia/Shanghai' })
runScheduledCollectionTasks()
runScheduledAmscRunwaySnapshot()

const shutdown = () => {
  schedulerRepository.updateStatus('auto_collect', false)
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
