/**
 * 独立运行的调度器脚本
 * 用于 PM2 管理的场景
 *
 * 日志会写入数据库，可在 /scheduler 页面查看
 */
import cron from 'node-cron'
import { schedulerRepository, SchedulerType } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'
import {
  collectChengduWeather,
  getChengduPredictionWindowLabel,
  isChengduPredictionWindow,
} from '@/services/weather-collector-service'
import { collectAnchorMetars } from '@/services/anchor-metar-collector-service'
import { buildBeijingWeatherBundle } from '@/services/beijing-weather-service'
import {
  collectGeovisData,
  getGeovisAirports,
} from '@/services/geovis-collector-service'
import {
  weatherCollectionTaskRepository,
  WeatherCollectionTask,
} from '@/database/repositories/weather-collection-task-repository'

const TYPE_AUTO_COLLECT = 'auto_collect' as const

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

let isWeatherCollectRunning = false
async function runWeatherCollectTask() {
  if (isWeatherCollectRunning) {
    console.log('[WEATHER-COLLECT] 上一次任务未完成，跳过')
    return
  }
  isWeatherCollectRunning = true
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, true, toBeijingTimeString())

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

    log(TYPE_AUTO_COLLECT, 'running', `开始天气采集: ${dueTasks.map((task) => task.city_key).join(', ')}`)

    for (const task of dueTasks) {
      await runSingleWeatherTask(task)
    }

    const duration = Date.now() - startTime
    log(TYPE_AUTO_COLLECT, 'success', `天气采集完成: ${dueTasks.length}个城市`, {
      duration_ms: duration,
      cities: dueTasks.map((task) => task.city_key),
    })
  } catch (e: any) {
    const duration = Date.now() - startTime
    log(TYPE_AUTO_COLLECT, 'error', `天气采集异常: ${e?.message || String(e)}`, {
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

    if (task.collector_key === 'geovis') {
      const airports = getGeovisAirports()
      const airport = airports.find((a) => a.city_key === task.city_key)
      if (!airport) {
        const message = `未找到机场配置: ${task.city_key}`
        weatherCollectionTaskRepository.markTaskRun(task.city_key, 'skipped', message)
        console.log(`[WEATHER-COLLECT] ${task.city_key} 跳过: ${message}`)
        return
      }
      const result = await collectGeovisData(task.city_key, airport.geovis_area_code)
      weatherCollectionTaskRepository.markTaskRun(
        task.city_key,
        result.success ? 'success' : 'error',
        result.error ?? null,
        result.data ? JSON.stringify(result.data) : null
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

// 初始化
console.log('[SCHEDULER] started')
console.log('[SCHEDULER] cron: auto_collect */5 * * * * (every 5min, also persists anchor METAR history)')
console.log('[SCHEDULER] timezone: Asia/Shanghai')

// 确保数据库表存在
schedulerRepository.ensureTables()
// 标记为运行中（PM2 独立进程管理的任务）
schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, true)
log(
  TYPE_AUTO_COLLECT,
  'success',
  `已启动，每 5 分钟常驻采集结算锚点 METAR；成都预测任务仍仅在 ${getChengduPredictionWindowLabel()} (Asia/Shanghai) 内按 15 分钟采集`
)

// auto_collect: 每 5 分钟检查一次，到期任务按各自 interval_minutes 执行
cron.schedule('*/5 * * * *', runWeatherCollectTask, { timezone: 'Asia/Shanghai' })

// 启动时立即执行一次
console.log('[SCHEDULER] running initial tasks...')
runWeatherCollectTask()

console.log('[SCHEDULER] running, press Ctrl+C to exit')

// 进程退出时标记为停止
process.on('SIGINT', () => {
  console.log('\n[SCHEDULER] 收到退出信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, false)
  log(TYPE_AUTO_COLLECT, 'success', '已停止')
  process.exit(0)
})

process.on('SIGTERM', () => {
  console.log('\n[SCHEDULER] 收到终止信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE_AUTO_COLLECT, false)
  log(TYPE_AUTO_COLLECT, 'success', '已停止')
  process.exit(0)
})
