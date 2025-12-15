import cron from 'node-cron'
import { runAutoCollect } from '@/scripts/auto-collect'
import { schedulerRepository, SchedulerType } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'

// 定时任务实例（内存）
const tasks: Record<SchedulerType, cron.ScheduledTask | null> = {
  auto_collect: null,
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
  // 自动恢复运行中的任务
  const types: SchedulerType[] = ['auto_collect', 'profile_refresh']
  for (const type of types) {
    const s = schedulerRepository.getStatus(type)
    if (s.is_running === 1 && !tasks[type]) {
      console.log(`[Scheduler:${type}] 自动恢复`)
      doStart(type, false)
    }
  }
}

function log(type: SchedulerType, status: 'running' | 'success' | 'error', msg: string, details?: any) {
  schedulerRepository.addLog(type, status, msg, details)
  checkpoint()
  console.log(`[Scheduler:${type}] ${status.toUpperCase()}: ${msg}`)
}

// ==================== 自动采集任务 ====================
function doStart(type: SchedulerType, writeLog: boolean) {
  if (tasks[type]) return false

  if (type === 'auto_collect') {
    // 每 30 分钟执行
    tasks[type] = cron.schedule('*/30 * * * *', async () => {
      log(type, 'running', '开始执行')
      schedulerRepository.updateStatus(type, true, toBeijingTimeString())
      try {
        const r = await runAutoCollect()
        const failed = r.events.filter(e => !e.success)
        const aiInfo = r.summary.aiSuccess > 0 ? `，AI分析 ${r.summary.aiSuccess} 场` : ''
        const recommendInfo = r.summary.aiRecommend > 0 ? `(${r.summary.aiRecommend}场推荐)` : ''
        if (r.syncEvents.error) {
          log(type, 'error', `同步失败`, { error: r.syncEvents.error })
        } else if (r.upcomingCount === 0) {
          log(type, 'success', `同步 ${r.syncEvents.saved} 场，无待采集比赛`)
        } else if (failed.length > 0) {
          log(type, 'error', `${r.summary.success}/${r.summary.total} 成功${aiInfo}${recommendInfo}`, {
            failed: failed.map(e => ({ id: e.eventId, title: e.title.substring(0, 30), err: e.error })),
            ai: { success: r.summary.aiSuccess, recommend: r.summary.aiRecommend }
          })
        } else {
          log(type, 'success', `同步 ${r.syncEvents.saved} 场，采集 ${r.summary.success} 场成功${aiInfo}${recommendInfo}`, {
            events: r.events.map(e => ({
              title: e.title.substring(0, 25),
              ai: e.aiAnalysis?.recommend ? `✓${e.aiAnalysis.direction}` : e.aiAnalysis?.success === false ? '✗' : '-'
            }))
          })
        }
      } catch (e) {
        log(type, 'error', '异常', { error: String(e) })
      }
    }, { timezone: 'Asia/Shanghai' })
  } else if (type === 'profile_refresh') {
    // 每天 7:00 和 17:00 执行
    tasks[type] = cron.schedule('0 7,17 * * *', async () => {
      const startTime = Date.now()
      log(type, 'running', '开始刷新用户画像')
      schedulerRepository.updateStatus(type, true, toBeijingTimeString())
      try {
        // 直接调用内部函数，避免 HTTP 请求问题
        const { runProfileRefresh } = await import('@/scripts/profile-refresh')
        type ProgressType = { current: number; total: number; success: number; failed: number; currentUser?: string }
        const result = await runProfileRefresh((progress: ProgressType) => {
          // 每处理 5 个用户记录一次进度
          if (progress.current % 5 === 0 || progress.current === progress.total) {
            log(type, 'running', `进度: ${progress.current}/${progress.total}`, {
              success: progress.success,
              failed: progress.failed,
              current_user: progress.currentUser?.slice(0, 10)
            })
          }
        })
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
  }

  if (writeLog) {
    schedulerRepository.updateStatus(type, true)
    const desc = type === 'auto_collect' ? '每 30 分钟' : '每天 7:00/17:00'
    log(type, 'success', `已启动，${desc}执行`)
  }
  return true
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
  const s = schedulerRepository.getStatus(type)
  if (s.is_running === 1) {
    if (!tasks[type]) doStart(type, false)
    return { success: false, message: '已在运行中' }
  }
  try {
    doStart(type, true)
    return { success: true, message: '已启动' }
  } catch (e) {
    log(type, 'error', '启动失败', String(e))
    return { success: false, message: '启动失败', error: String(e) }
  }
}

export function stopScheduler(type: SchedulerType) {
  ensureInitialized()
  const s = schedulerRepository.getStatus(type)
  if (s.is_running !== 1) {
    return { success: false, message: '未运行' }
  }
  try {
    if (tasks[type]) {
      tasks[type]!.stop()
      tasks[type] = null
    }
    schedulerRepository.updateStatus(type, false)
    log(type, 'success', '已停止')
    return { success: true, message: '已停止' }
  } catch (e) {
    log(type, 'error', '停止失败', String(e))
    return { success: false, message: '停止失败', error: String(e) }
  }
}
