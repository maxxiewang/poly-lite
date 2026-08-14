import cron from 'node-cron'
import { schedulerRepository } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'
import { runWeatherCollectionTasks } from '@/services/weather-task-runner'

let taskRunning = false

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

schedulerRepository.ensureTables()
schedulerRepository.updateStatus('auto_collect', true)
console.log('[WEATHER-TASK-SCHEDULER] started, cron: * * * * * (Asia/Shanghai)')

cron.schedule('* * * * *', runScheduledCollectionTasks, { timezone: 'Asia/Shanghai' })
runScheduledCollectionTasks()

const shutdown = () => {
  schedulerRepository.updateStatus('auto_collect', false)
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
