import { schedulerRepository, SchedulerType } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'

let initialized = false

function ensureInitialized() {
  if (initialized) return
  initialized = true
  schedulerRepository.ensureTables()
}

// ==================== 公开 API ====================
export function getSchedulerStatus(type: SchedulerType) {
  ensureInitialized()
  const s = schedulerRepository.getStatus(type)
  const logs = schedulerRepository.getLogs(type, 50)
  return {
    isRunning: s.is_running === 1,
    lastRunAt: s.last_run_at,
    logs: logs.map(l => ({
      timestamp: l.timestamp,
      status: l.status as 'running' | 'success' | 'error',
      message: l.message,
      details: l.details ? JSON.parse(l.details) : undefined
    }))
  }
}

export function startScheduler(type: SchedulerType) {
  ensureInitialized()
  // auto_collect 由 PM2 独立进程管理，不允许在此启动
  return { success: false, message: `${type} 由 PM2 独立进程管理，请使用 PM2 控制` }
}

export function stopScheduler(type: SchedulerType) {
  ensureInitialized()
  // auto_collect 由 PM2 独立进程管理，不允许在此停止
  return { success: false, message: `${type} 由 PM2 独立进程管理，请使用 PM2 控制` }
}
