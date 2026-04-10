/**
 * 独立运行的调度器脚本
 * 用于 PM2 管理的场景
 * 
 * 日志会写入数据库，可在 /scheduler 页面查看
 */
import cron from 'node-cron'
import { runAutoCollect } from './auto-collect'
import { runEventSync } from './event-sync'
import { smartMoneyService } from '@/services/smart-money-service'
import { schedulerRepository, SchedulerType } from '@/database/repositories/scheduler-repository'
import { monitorConfigRepository } from '@/database/repositories/monitor-config-repository'
import { checkpoint } from '@/database/db'
import {
  OFFICIAL_TASKS,
  collectOfficialLeaderboard,
  scanOfficialLeaderboard,
} from '@/services/official-leaderboard-service'
import {
  collectChengduWeather,
  getChengduPredictionWindowLabel,
  isChengduPredictionWindow,
} from '@/services/weather-collector-service'
import { collectAnchorMetars } from '@/services/anchor-metar-collector-service'
import { buildBeijingWeatherBundle } from '@/services/beijing-weather-service'
import {
  weatherCollectionTaskRepository,
  WeatherCollectionTask,
} from '@/database/repositories/weather-collection-task-repository'

const TYPE_AUTO_COLLECT = 'auto_collect' as const
const TYPE_MONITOR = 'monitor' as const
const TYPE_PROFILE_REFRESH = 'profile_refresh' as const
const TYPE_OFFICIAL_LEADERBOARD = 'official_leaderboard' as const
const TYPE_EVENT_SYNC = 'event_sync' as const
const TYPE_WALLET_MONITOR = 'wallet_monitor' as const
const TYPE_WEATHER_COLLECT = 'weather_collect' as const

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
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[SCHEDULER:${type}] ${ts} ${status.toUpperCase()} | ${msg}`)
}

/**
 * Event Sync 任务
 * 每 2 分钟同步一次比赛列表，确保不遗漏高交易量比赛
 */
async function runEventSyncTask() {
  log(TYPE_EVENT_SYNC, 'running', '开始同步比赛列表')
  schedulerRepository.updateStatus(TYPE_EVENT_SYNC, true, toBeijingTimeString())

  try {
    const result = await runEventSync()

    if (!result.success) {
      log(TYPE_EVENT_SYNC, 'error', `[${result.runId}] 同步失败`, { error: result.error })
    } else if (result.saved === 0) {
      log(TYPE_EVENT_SYNC, 'success', `[${result.runId}] 无新比赛`)
    } else {
      const newInfo = result.newEvents.length > 0
        ? `，新增 ${result.newEvents.length} 场: ${result.newEvents.map(e => e.title.substring(0, 15)).join(', ')}`
        : ''
      log(TYPE_EVENT_SYNC, 'success', `[${result.runId}] 保存 ${result.saved} 场${newInfo}`, {
        saved: result.saved,
        updated: result.updated,
        new: result.newEvents.length,
        duration_ms: result.durationMs
      })
    }
  } catch (e: any) {
    log(TYPE_EVENT_SYNC, 'error', '异常', { error: String(e) })
  }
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
    if (skipReasons.no_smart_money > 0) skipParts.push(`无聪明钱=${skipReasons.no_smart_money}`)
    if (skipReasons.no_consensus > 0) skipParts.push(`无共识=${skipReasons.no_consensus}`)
    if (skipReasons.consensus_check_failed > 0) skipParts.push(`共识检查失败=${skipReasons.consensus_check_failed}`)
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
  if (isMonitorRunning) {
    console.log('[MONITOR] 上一次任务未完成，跳过')
    return
  }
  isMonitorRunning = true

  try {
    const configs = monitorConfigRepository.getEnabled()
    if (configs.length === 0) {
      return
    }
    const now = new Date()
    const ts = now.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
    console.log(`[MONITOR] ${ts} 触发，${configs.length} 个联赛 ${configs.map(c => `${c.market}(≥${c.min_score})`).join(', ')}`)
    await smartMoneyService.syncMonitorMarkets(
      configs.map(c => ({ market: c.market, minScore: c.min_score }))
    )
  } catch (e) {
    console.error(`[MONITOR] 采集异常:`, e)
  } finally {
    isMonitorRunning = false
  }
}

/**
 * 用户画像刷新任务
 * 每天 4:00 执行一次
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
    console.error(`[SCHEDULER:${TYPE_PROFILE_REFRESH}] 异常详情:`, errorInfo)
    log(TYPE_PROFILE_REFRESH, 'error', `异常: ${e?.message || String(e)}`, errorInfo)
  }
}

/**
 * 钱包监控任务
 * 每分钟检查一次 smart_money_addresses 中的活跃地址是否有新交易
 */
let isWalletMonitorRunning = false
async function runWalletMonitorTask() {
  if (isWalletMonitorRunning) {
    console.log('[WALLET-MONITOR] 上一次任务未完成，跳过')
    return
  }
  isWalletMonitorRunning = true
  log(TYPE_WALLET_MONITOR, 'running', '开始检查钱包交易')
  schedulerRepository.updateStatus(TYPE_WALLET_MONITOR, true, toBeijingTimeString())

  const startTime = Date.now()
  try {
    const { runWalletMonitor } = await import('@/services/wallet-monitor-service')
    const result = await runWalletMonitor()
    const duration = Date.now() - startTime

    if (result.errors > 0) {
      log(TYPE_WALLET_MONITOR, 'success', `检查完成: ${result.checked}个地址, ${result.newTrades}笔新交易, ${result.errors}个错误`, {
        duration_ms: duration,
        ...result
      })
    } else if (result.newTrades > 0) {
      log(TYPE_WALLET_MONITOR, 'success', `发现 ${result.newTrades} 笔新交易 (${result.pushedAddresses}个地址)`, {
        duration_ms: duration,
        ...result
      })
    } else {
      log(TYPE_WALLET_MONITOR, 'success', `检查完成: ${result.checked}个地址, 无新交易`, {
        duration_ms: duration,
        checked: result.checked
      })
    }
  } catch (e: any) {
    const duration = Date.now() - startTime
    log(TYPE_WALLET_MONITOR, 'error', `异常: ${e?.message || String(e)}`, {
      duration_ms: duration,
      stack: e?.stack?.split('\n').slice(0, 3).join('\n')
    })
  } finally {
    isWalletMonitorRunning = false
  }
}

let isWeatherCollectRunning = false
async function runWeatherCollectTask() {
  if (isWeatherCollectRunning) {
    console.log('[WEATHER-COLLECT] 上一次任务未完成，跳过')
    return
  }
  isWeatherCollectRunning = true
  schedulerRepository.updateStatus(TYPE_WEATHER_COLLECT, true, toBeijingTimeString())

  const startTime = Date.now()
  try {
    const anchorMetars = await collectAnchorMetars()
    if (anchorMetars.length > 0) {
      console.log(
        `[WEATHER-COLLECT] 锚点 METAR 已更新: ${anchorMetars
          .map((item) => `${item.stationId}@${item.tempC ?? '--'}C`)
          .join(', ')}`
      )
    } else {
      console.log('[WEATHER-COLLECT] 锚点 METAR 本轮无可写入新值')
    }

    weatherCollectionTaskRepository.ensureTables()
    const tasks = weatherCollectionTaskRepository.getEnabledTasks()
    if (tasks.length === 0) {
      console.log('[WEATHER-COLLECT] 控制表为空或没有启用城市，跳过城市预测任务')
      return
    }

    const now = new Date()
    const dueTasks = tasks.filter((task) => weatherCollectionTaskRepository.isDue(task, now))
    if (dueTasks.length === 0) {
      console.log('[WEATHER-COLLECT] 没有到期的天气任务，跳过请求')
      return
    }

    log(TYPE_WEATHER_COLLECT, 'running', `开始天气采集: ${dueTasks.map((task) => task.city_key).join(', ')}`)

    for (const task of dueTasks) {
      await runSingleWeatherTask(task)
    }

    const duration = Date.now() - startTime
    log(TYPE_WEATHER_COLLECT, 'success', `天气采集完成: ${dueTasks.length}个城市`, {
      duration_ms: duration,
      cities: dueTasks.map((task) => task.city_key),
    })
  } catch (e: any) {
    const duration = Date.now() - startTime
    log(TYPE_WEATHER_COLLECT, 'error', `天气采集异常: ${e?.message || String(e)}`, {
      duration_ms: duration,
      stack: e?.stack?.split('\n').slice(0, 3).join('\n'),
    })
  } finally {
    isWeatherCollectRunning = false
  }
}

async function runSingleWeatherTask(task: WeatherCollectionTask) {
  try {
    if (task.collector_key === 'chengdu') {
      if (!isChengduPredictionWindow()) {
        console.log(
          `[WEATHER-COLLECT] ${task.city_key} 跳过: 当前不在预测时段 ${getChengduPredictionWindowLabel()} (Asia/Shanghai)`
        )
        return
      }
      const result = await collectChengduWeather()
      weatherCollectionTaskRepository.markTaskRun(task.city_key, 'success', null, JSON.stringify(result))
      console.log(
        `[WEATHER-COLLECT] ${task.city_key} 完成: best=${result.bestProxy?.proxy || 'n/a'} target=${result.projection.projectedTargetBucketLow ?? '--'}-${result.projection.projectedTargetBucketHigh ?? '--'}`
      )
      return
    }

    if (task.collector_key === 'beijing') {
      const result = await buildBeijingWeatherBundle()
      weatherCollectionTaskRepository.markTaskRun(task.city_key, 'success', null, JSON.stringify(result))
      console.log(
        `[WEATHER-COLLECT] ${task.city_key} 完成: anchor=${result.oracle.stationId} target=${result.signalSummary.peak_window_projection.projected_target_bucket_low ?? '--'}-${result.signalSummary.peak_window_projection.projected_target_bucket_high ?? '--'}`
      )
      return
    }

    const message = `unsupported collector_key: ${task.collector_key}`
    weatherCollectionTaskRepository.markTaskRun(task.city_key, 'skipped', message)
    console.log(`[WEATHER-COLLECT] ${task.city_key} 跳过: ${message}`)
  } catch (error: any) {
    const message = error?.message || String(error)
    weatherCollectionTaskRepository.markTaskRun(task.city_key, 'error', message)
    console.error(`[WEATHER-COLLECT] ${task.city_key} 失败`, error)
  }
}

/**
 * 官方排行榜定时任务
 * 日榜: 每天 00:30
 * 周榜: 每周一 01:00
 * 月榜: 每月1日 02:00
 */
let isOfficialLeaderboardRunning = false
async function runOfficialLeaderboardTask(taskType: 'daily' | 'weekly' | 'monthly') {
  if (isOfficialLeaderboardRunning) {
    console.log('[OFFICIAL-LEADERBOARD] 上一次任务未完成，跳过')
    return
  }
  isOfficialLeaderboardRunning = true

  const taskMap = {
    daily: OFFICIAL_TASKS.find(t => t.timePeriod === 'day')!,
    weekly: OFFICIAL_TASKS.find(t => t.timePeriod === 'week')!,
    monthly: OFFICIAL_TASKS.find(t => t.timePeriod === 'month')!,
  }
  const task = taskMap[taskType]

  log(TYPE_OFFICIAL_LEADERBOARD, 'running', `开始执行 ${task.name}`)
  schedulerRepository.updateStatus(TYPE_OFFICIAL_LEADERBOARD, true, toBeijingTimeString())

  const startTime = Date.now()
  try {
    // 第一步：采集排行榜
    console.log(`[OFFICIAL-LEADERBOARD] 开始采集 ${task.name}`)
    const collectResult = await collectOfficialLeaderboard(task.timePeriod, task.category)

    if (!collectResult.success) {
      throw new Error(collectResult.error || '采集失败')
    }

    // 第二步：全量扫描
    console.log(`[OFFICIAL-LEADERBOARD] 开始扫描 ${task.name}`)
    const scanResult = await scanOfficialLeaderboard(task.timePeriod, task.category)

    const duration = Date.now() - startTime
    log(TYPE_OFFICIAL_LEADERBOARD, 'success', `${task.name} 完成: 采集${collectResult.count}条, 扫描${scanResult.success}/${scanResult.total}`, {
      task: task.name,
      collected: collectResult.count,
      scan: scanResult,
      duration_ms: duration
    })
  } catch (e: any) {
    const duration = Date.now() - startTime
    const errorInfo = {
      name: e?.name,
      message: e?.message,
      stack: e?.stack?.split('\n').slice(0, 3).join('\n'),
      duration_ms: duration
    }
    console.error(`[SCHEDULER:${TYPE_OFFICIAL_LEADERBOARD}] 异常详情:`, errorInfo)
    log(TYPE_OFFICIAL_LEADERBOARD, 'error', `${task.name} 异常: ${e?.message || String(e)}`, errorInfo)
  } finally {
    isOfficialLeaderboardRunning = false
  }
}

// 初始化
console.log('[SCHEDULER] started')
console.log('[SCHEDULER] cron: event_sync * * * * * (every 1min)')
console.log('[SCHEDULER] cron: auto_collect */30 * * * * (every 30min)')
console.log('[SCHEDULER] cron: monitor * * * * * (every 1min)')
console.log('[SCHEDULER] cron: profile_refresh 0 4 * * * (4:00)')
console.log('[SCHEDULER] cron: official_leaderboard_daily 0 2 * * * (02:00)')
console.log('[SCHEDULER] cron: official_leaderboard_weekly 0 3 * * * (03:00)')
console.log('[SCHEDULER] cron: wallet_monitor * * * * * (every 1min)')
console.log('[SCHEDULER] cron: weather_collect */5 * * * * (every 5min, also persists anchor METAR history)')
console.log('[SCHEDULER] timezone: Asia/Shanghai')

// 确保数据库表存在
schedulerRepository.ensureTables()
// 标记为运行中（PM2 独立进程管理的任务）
schedulerRepository.updateStatus(TYPE_EVENT_SYNC, true)
schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, true)
schedulerRepository.updateStatus(TYPE_PROFILE_REFRESH, true)
schedulerRepository.updateStatus(TYPE_OFFICIAL_LEADERBOARD, true)
schedulerRepository.updateStatus(TYPE_WALLET_MONITOR, true)
schedulerRepository.updateStatus(TYPE_WEATHER_COLLECT, true)
log(TYPE_EVENT_SYNC, 'success', '已启动，每 1 分钟执行')
log(TYPE_AUTO_COLLECT, 'success', '已启动，每 30 分钟执行')
log(TYPE_PROFILE_REFRESH, 'success', '已启动，每天 4:00 执行')
log(TYPE_OFFICIAL_LEADERBOARD, 'success', '已启动，日榜02:00/周榜03:00/月榜05:00')
log(TYPE_WALLET_MONITOR, 'success', '已启动，每 1 分钟执行')
log(
  TYPE_WEATHER_COLLECT,
  'success',
  `已启动，每 5 分钟常驻采集结算锚点 METAR；成都预测任务仍仅在 ${getChengduPredictionWindowLabel()} (Asia/Shanghai) 内按 15 分钟采集`
)

// event_sync: 每 1 分钟执行一次
cron.schedule('* * * * *', runEventSyncTask, { timezone: 'Asia/Shanghai' })

// auto_collect: 每 30 分钟执行一次
cron.schedule('0,30 * * * *', runAutoCollectTask, { timezone: 'Asia/Shanghai' })

// monitor: 每 1 分钟执行一次
cron.schedule('* * * * *', runMonitorTask, { timezone: 'Asia/Shanghai' })

// profile_refresh: 每天 4:00 执行一次
cron.schedule('0 4 * * *', runProfileRefreshTask, { timezone: 'Asia/Shanghai' })

// official_leaderboard 日榜: 每天 02:00 执行
cron.schedule('0 2 * * *', () => runOfficialLeaderboardTask('daily'), { timezone: 'Asia/Shanghai' })

// official_leaderboard 周榜: 每天 03:00 执行
cron.schedule('0 3 * * *', () => runOfficialLeaderboardTask('weekly'), { timezone: 'Asia/Shanghai' })

// official_leaderboard 月榜: 每天 05:00 执行
cron.schedule('0 5 * * *', () => runOfficialLeaderboardTask('monthly'), { timezone: 'Asia/Shanghai' })

// wallet_monitor: 每 1 分钟执行一次
cron.schedule('* * * * *', runWalletMonitorTask, { timezone: 'Asia/Shanghai' })

// weather_collect: 每 5 分钟检查一次，到期任务按各自 interval_minutes 执行
cron.schedule('*/5 * * * *', runWeatherCollectTask, { timezone: 'Asia/Shanghai' })

// 启动时立即执行一次
console.log('[SCHEDULER] running initial tasks...')
runEventSyncTask()
runAutoCollectTask()
runWalletMonitorTask()
runWeatherCollectTask()

console.log('[SCHEDULER] running, press Ctrl+C to exit')

// 进程退出时标记为停止
process.on('SIGINT', () => {
  console.log('\n[SCHEDULER] 收到退出信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE_EVENT_SYNC, false)
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, false)
  schedulerRepository.updateStatus(TYPE_OFFICIAL_LEADERBOARD, false)
  schedulerRepository.updateStatus(TYPE_WALLET_MONITOR, false)
  schedulerRepository.updateStatus(TYPE_WEATHER_COLLECT, false)
  log(TYPE_EVENT_SYNC, 'success', '已停止')
  log(TYPE_AUTO_COLLECT, 'success', '已停止')
  log(TYPE_OFFICIAL_LEADERBOARD, 'success', '已停止')
  log(TYPE_WALLET_MONITOR, 'success', '已停止')
  log(TYPE_WEATHER_COLLECT, 'success', '已停止')
  process.exit(0)
})

process.on('SIGTERM', () => {
  console.log('\n[SCHEDULER] 收到终止信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE_EVENT_SYNC, false)
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, false)
  schedulerRepository.updateStatus(TYPE_PROFILE_REFRESH, false)
  schedulerRepository.updateStatus(TYPE_OFFICIAL_LEADERBOARD, false)
  schedulerRepository.updateStatus(TYPE_WALLET_MONITOR, false)
  schedulerRepository.updateStatus(TYPE_WEATHER_COLLECT, false)
  log(TYPE_EVENT_SYNC, 'success', '已停止')
  log(TYPE_AUTO_COLLECT, 'success', '已停止')
  log(TYPE_PROFILE_REFRESH, 'success', '已停止')
  log(TYPE_OFFICIAL_LEADERBOARD, 'success', '已停止')
  log(TYPE_WALLET_MONITOR, 'success', '已停止')
  log(TYPE_WEATHER_COLLECT, 'success', '已停止')
  process.exit(0)
})
