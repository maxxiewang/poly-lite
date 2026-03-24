/**
 * 独立运行的调度器脚本
 * 用于 PM2 管理的场景
 * 
 * 日志会写入数据库，可在 /scheduler 页面查看
 */
import cron from 'node-cron'
import { runAutoCollect } from './auto-collect'
import { smartMoneyService } from '@/services/smart-money-service'
import { schedulerRepository, SchedulerType } from '@/database/repositories/scheduler-repository'
import { monitorConfigRepository } from '@/database/repositories/monitor-config-repository'
import { checkpoint } from '@/database/db'

const TYPE_AUTO_COLLECT = 'auto_collect' as const
const TYPE_MONITOR = 'monitor' as const
const TYPE_PROFILE_REFRESH = 'profile_refresh' as const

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

function log(type: SchedulerType, status: 'running' | 'success' | 'error', msg: string, details?: any) {
  schedulerRepository.addLog(type, status, msg, details)
  checkpoint()
  console.log(`[Scheduler:${type}] ${status.toUpperCase()}: ${msg}`)
}

async function runAutoCollectTask() {
  log(TYPE_AUTO_COLLECT, 'running', '开始执行')
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, true, toBeijingTimeString())

  try {
    const r = await runAutoCollect()
    const failed = r.events.filter(e => !e.success)

    // 构建 AI 跳过原因汇总
    const skipReasons = r.summary.aiSkipped
    const skipParts: string[] = []
    if (skipReasons.users_insufficient > 0) skipParts.push(`用户不足=${skipReasons.users_insufficient}`)
    if (skipReasons.already_analyzed > 0) skipParts.push(`已分析=${skipReasons.already_analyzed}`)
    if (skipReasons.check_failed > 0) skipParts.push(`检查失败=${skipReasons.check_failed}`)
    if (skipReasons.analyze_failed > 0) skipParts.push(`分析失败=${skipReasons.analyze_failed}`)
    if (skipReasons.collect_failed > 0) skipParts.push(`采集失败=${skipReasons.collect_failed}`)

    const aiInfo = r.summary.aiSuccess > 0 ? `，AI=${r.summary.aiSuccess}` : ''
    const recommendInfo = r.summary.aiRecommend > 0 ? `(推荐${r.summary.aiRecommend})` : ''
    const skipInfo = skipParts.length > 0 ? `，跳过: ${skipParts.join(', ')}` : ''

    if (r.syncEvents.error) {
      log(TYPE_AUTO_COLLECT, 'error', `[${r.runId}] 同步失败`, { error: r.syncEvents.error })
    } else if (r.upcomingCount === 0) {
      log(TYPE_AUTO_COLLECT, 'success', `[${r.runId}] 同步${r.syncEvents.saved}场，无待采集`)
    } else if (failed.length > 0) {
      log(TYPE_AUTO_COLLECT, 'error', `[${r.runId}] 采集${r.summary.success}/${r.summary.total}${aiInfo}${recommendInfo}${skipInfo}`, {
        runId: r.runId,
        failed: failed.map(e => ({ id: e.eventId.slice(0, 8), title: e.title.substring(0, 25), err: e.error })),
        aiSkipped: r.summary.aiSkipped
      })
    } else {
      log(TYPE_AUTO_COLLECT, 'success', `[${r.runId}] 同步${r.syncEvents.saved}，采集${r.summary.success}/${r.summary.total}${aiInfo}${recommendInfo}${skipInfo}`, {
        runId: r.runId,
        events: r.events.map(e => ({
          title: e.title.substring(0, 20),
          ai: e.aiAnalysis?.recommend ? `BET:${e.aiAnalysis.direction}` : e.aiAnalysis?.skipReason || '-'
        })),
        aiSkipped: r.summary.aiSkipped
      })
    }
  } catch (e) {
    log(TYPE_AUTO_COLLECT, 'error', '异常', { error: String(e) })
  }
}

/**
 * Monitor 任务
 * 根据 monitor_config 配置采集指定联赛的聪明钱持仓
 */
let isMonitorRunning = false
async function runMonitorTask() {
  console.log(`[Monitor] ${toBeijingTimeString()} 定时任务触发`)
  // 防止任务重叠
  if (isMonitorRunning) {
    console.log('[Monitor] 上一次任务未完成，跳过')
    return
  }
  isMonitorRunning = true

  try {
    // 读取启用的配置
    const configs = monitorConfigRepository.getEnabled()
    console.log(`[Monitor] 读取配置: ${configs.length} 个启用的联赛`)
    if (configs.length === 0) {
      console.log('[Monitor] 无启用的配置，跳过')
      return
    }

    console.log(`[Monitor] 开始采集: ${configs.map(c => `${c.market}(≥${c.min_score})`).join(', ')}`)
    log(TYPE_MONITOR, 'running', `开始执行: ${configs.map(c => c.market).join(',')}`)
    schedulerRepository.updateStatus(TYPE_MONITOR, true, toBeijingTimeString())

    const r = await smartMoneyService.syncMonitorMarkets(
      configs.map(c => ({ market: c.market, minScore: c.min_score }))
    )

    if (r.eventsCount === 0) {
      log(TYPE_MONITOR, 'success', `${r.markets.join(',')} 无比赛`)
    } else {
      log(TYPE_MONITOR, 'success', `${r.markets.join(',')} ${r.eventsCount}场, ${r.usersCount}用户, ${r.positionsCount}条, ${(r.duration / 1000).toFixed(1)}s`, {
        markets: r.markets,
        eventsCount: r.eventsCount,
        usersCount: r.usersCount,
        positionsCount: r.positionsCount,
        duration: r.duration
      })
    }
  } catch (e) {
    console.error(`[Monitor] 采集异常:`, e)
    log(TYPE_MONITOR, 'error', '异常', { error: String(e) })
  } finally {
    isMonitorRunning = false
  }
}

/**
 * 用户画像刷新任务
 * 每天 7:00 和 17:00 执行
 */
async function runProfileRefreshTask() {
  log(TYPE_PROFILE_REFRESH, 'running', '开始刷新用户画像')
  schedulerRepository.updateStatus(TYPE_PROFILE_REFRESH, true, toBeijingTimeString())

  try {
    const { runProfileRefresh } = await import('./profile-refresh')
    const result = await runProfileRefresh()

    if (result.failed > 0) {
      log(TYPE_PROFILE_REFRESH, 'success', `刷新完成: ${result.success}/${result.total} 成功，${result.failed} 失败`, {
        duration_ms: result.duration_ms,
        success: result.success,
        failed: result.failed,
        errors: result.errors?.slice(0, 5)
      })
    } else {
      log(TYPE_PROFILE_REFRESH, 'success', `刷新完成: ${result.success}/${result.total} 成功`, {
        duration_ms: result.duration_ms,
        success: result.success
      })
    }
  } catch (e: any) {
    const errorInfo = {
      name: e?.name,
      message: e?.message,
      stack: e?.stack?.split('\n').slice(0, 3).join('\n')
    }
    console.error(`[Scheduler:${TYPE_PROFILE_REFRESH}] 异常详情:`, errorInfo)
    log(TYPE_PROFILE_REFRESH, 'error', `异常: ${e?.message || String(e)}`, errorInfo)
  }
}

// 初始化
console.log('[Scheduler] started')
console.log('[Scheduler] cron: auto_collect */30 * * * * (every 30min)')
console.log('[Scheduler] cron: monitor * * * * * (every 1min)')
console.log('[Scheduler] cron: profile_refresh 0 7,17 * * * (7:00,17:00)')
console.log('[Scheduler] timezone: Asia/Shanghai')

// 确保数据库表存在
schedulerRepository.ensureTables()
// 标记为运行中
schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, true)
schedulerRepository.updateStatus(TYPE_MONITOR, true)
schedulerRepository.updateStatus(TYPE_PROFILE_REFRESH, true)
log(TYPE_AUTO_COLLECT, 'success', '已启动，每 30 分钟执行')
log(TYPE_MONITOR, 'success', '已启动，每 1 分钟执行')
log(TYPE_PROFILE_REFRESH, 'success', '已启动，每天 7:00/17:00 执行')

// auto_collect: 每 30 分钟执行一次
cron.schedule('0,30 * * * *', runAutoCollectTask, { timezone: 'Asia/Shanghai' })

// monitor: 每 1 分钟执行一次
cron.schedule('* * * * *', runMonitorTask, { timezone: 'Asia/Shanghai' })

// profile_refresh: 每天 7:00 和 17:00 执行
cron.schedule('0 7,17 * * *', runProfileRefreshTask, { timezone: 'Asia/Shanghai' })

// 启动时立即执行一次
console.log('[Scheduler] running initial tasks...')
runAutoCollectTask()

console.log('[Scheduler] running, press Ctrl+C to exit')

// 进程退出时标记为停止
process.on('SIGINT', () => {
  console.log('\n[Scheduler] 收到退出信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, false)
  schedulerRepository.updateStatus(TYPE_MONITOR, false)
  log(TYPE_AUTO_COLLECT, 'success', '已停止')
  log(TYPE_MONITOR, 'success', '已停止')
  process.exit(0)
})

process.on('SIGTERM', () => {
  console.log('\n[Scheduler] 收到终止信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, false)
  schedulerRepository.updateStatus(TYPE_MONITOR, false)
  schedulerRepository.updateStatus(TYPE_PROFILE_REFRESH, false)
  log(TYPE_AUTO_COLLECT, 'success', '已停止')
  log(TYPE_MONITOR, 'success', '已停止')
  log(TYPE_PROFILE_REFRESH, 'success', '已停止')
  process.exit(0)
})
