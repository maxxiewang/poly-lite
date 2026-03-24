import cron from 'node-cron'
import { schedulerRepository, SchedulerType } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'

// 定时任务实例（内存）- 只保留 profile_refresh
const tasks: { profile_refresh: cron.ScheduledTask | null } = {
  profile_refresh: null
}
let initialized = false

// 获取北京时间字符串（格式：YYYY-MM-DD HH:mm:ss）
function toBeijingTimeString(): string {
  const now = new Date()
  const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  const y = beijing.getFullYear()
  const m = String(beijing.getMonth() + 1).padStart(2, '0')
  const d = String(beijing.getDate()).padStart(2, '0')
  const h = String(beijing.getHours()).padStart(2, '0')
  const min = String(beijing.getMinutes()).padStart(2, '0')
  const s = String(beijing.getSeconds()).padStart(2, '0')
  return `${y}-${m}-${d} ${h}:${min}:${s}`
}

function ensureInitialized() {
  if (initialized) return
  initialized = true
  schedulerRepository.ensureTables()
  // 自动恢复 profile_refresh 任务（auto_collect 由 PM2 独立进程管理）
  const s = schedulerRepository.getStatus('profile_refresh')
  if (s.is_running === 1 && !tasks.profile_refresh) {
    console.log(`[Scheduler:profile_refresh] 自动恢复`)
    doStart('profile_refresh', false)
  }
}

function log(type: SchedulerType, status: 'running' | 'success' | 'error', msg: string, details?: any) {
  schedulerRepository.addLog(type, status, msg, details)
  checkpoint()
  console.log(`[Scheduler:${type}] ${status.toUpperCase()}: ${msg}`)
}

// ==================== 用户画像刷新任务 ====================
function doStart(type: 'profile_refresh', writeLog: boolean) {
  if (tasks.profile_refresh) return false

  // 每天 7:00 和 17:00 执行
  tasks.profile_refresh = cron.schedule('0 7,17 * * *', async () => {
    const startTime = Date.now()
    log(type, 'running', '开始刷新用户画像')
    schedulerRepository.updateStatus(type, true, toBeijingTimeString())
    try {
      // 直接调用内部函数，避免 HTTP 请求问题
      const { runProfileRefresh } = await import('@/scripts/profile-refresh')
      const result = await runProfileRefresh()
      const duration = Date.now() - startTime
      if (result.failed > 0) {
        log(type, 'success', `刷新完成: ${result.success}/${result.total} 成功，${result.failed} 失败`, {
          duration_ms: duration,
          success: result.success,
          failed: result.failed,
          errors: result.errors?.slice(0, 5)
        })
      } else {
        log(type, 'success', `刷新完成: ${result.success}/${result.total} 成功`, {
          duration_ms: duration,
          success: result.success
        })
      }
    } catch (e: any) {
      const duration = Date.now() - startTime
      const errorInfo = {
        name: e?.name,
        message: e?.message,
        cause: e?.cause ? String(e.cause) : undefined,
        code: e?.code,
        stack: e?.stack?.split('\n').slice(0, 3).join('\n'),
        duration_ms: duration
      }
      console.error(`[Scheduler:${type}] 异常详情:`, errorInfo)
      log(type, 'error', `异常: ${e?.message || String(e)}`, errorInfo)
    }
  }, { timezone: 'Asia/Shanghai' })

  if (writeLog) {
    schedulerRepository.updateStatus(type, true)
    log(type, 'success', `已启动，每天 7:00/17:00 执行`)
  }
  return true
}

// ==================== 公开 API ====================
export function getSchedulerStatus(type: SchedulerType) {
  ensureInitialized()
  // auto_collect 状态从数据库读取（由 PM2 进程写入），但不在此服务管理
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

  // auto_collect 和 profile_refresh 由 PM2 独立进程管理，不允许在此启动
  if (type === 'auto_collect' || type === 'profile_refresh') {
    return { success: false, message: `${type} 由 PM2 独立进程管理，请使用 PM2 控制` }
  }

  const s = schedulerRepository.getStatus(type)
  if (s.is_running === 1) {
    if (!tasks.profile_refresh) doStart('profile_refresh', false)
    return { success: false, message: '已在运行中' }
  }
  try {
    doStart('profile_refresh', true)
    return { success: true, message: '已启动' }
  } catch (e) {
    log(type, 'error', '启动失败', String(e))
    return { success: false, message: '启动失败', error: String(e) }
  }
}

export function stopScheduler(type: SchedulerType) {
  ensureInitialized()

  // auto_collect 和 profile_refresh 由 PM2 独立进程管理，不允许在此停止
  if (type === 'auto_collect' || type === 'profile_refresh') {
    return { success: false, message: `${type} 由 PM2 独立进程管理，请使用 PM2 控制` }
  }

  const s = schedulerRepository.getStatus(type)
  if (s.is_running !== 1) {
    return { success: false, message: '未运行' }
  }
  try {
    if (tasks.profile_refresh) {
      tasks.profile_refresh.stop()
      tasks.profile_refresh = null
    }
    schedulerRepository.updateStatus(type, false)
    log(type, 'success', '已停止')
    return { success: true, message: '已停止' }
  } catch (e) {
    log(type, 'error', '停止失败', String(e))
    return { success: false, message: '停止失败', error: String(e) }
  }
}
