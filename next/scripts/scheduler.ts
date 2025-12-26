/**
 * 独立运行的调度器脚本
 * 用于 PM2 管理的场景
 * 
 * 日志会写入数据库，可在 /scheduler 页面查看
 */
import cron from 'node-cron'
import { runAutoCollect } from './auto-collect'
import { schedulerRepository } from '@/database/repositories/scheduler-repository'
import { checkpoint } from '@/database/db'

const TYPE = 'auto_collect' as const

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

function log(status: 'running' | 'success' | 'error', msg: string, details?: any) {
  schedulerRepository.addLog(TYPE, status, msg, details)
  checkpoint()
  console.log(`[Scheduler:${TYPE}] ${status.toUpperCase()}: ${msg}`)
}

async function runTask() {
  log('running', '开始执行')
  schedulerRepository.updateStatus(TYPE, true, toBeijingTimeString())

  try {
    const r = await runAutoCollect()
    const failed = r.events.filter(e => !e.success)
    const aiInfo = r.summary.aiSuccess > 0 ? `，AI分析 ${r.summary.aiSuccess} 场` : ''
    const recommendInfo = r.summary.aiRecommend > 0 ? `(${r.summary.aiRecommend}场推荐)` : ''

    if (r.syncEvents.error) {
      log('error', `同步失败`, { error: r.syncEvents.error })
    } else if (r.upcomingCount === 0) {
      log('success', `同步 ${r.syncEvents.saved} 场，无待采集比赛`)
    } else if (failed.length > 0) {
      log('error', `${r.summary.success}/${r.summary.total} 成功${aiInfo}${recommendInfo}`, {
        failed: failed.map(e => ({ id: e.eventId, title: e.title.substring(0, 30), err: e.error })),
        ai: { success: r.summary.aiSuccess, recommend: r.summary.aiRecommend }
      })
    } else {
      log('success', `同步 ${r.syncEvents.saved} 场，采集 ${r.summary.success} 场成功${aiInfo}${recommendInfo}`, {
        events: r.events.map(e => ({
          title: e.title.substring(0, 25),
          ai: e.aiAnalysis?.recommend ? `✓${e.aiAnalysis.direction}` : e.aiAnalysis?.success === false ? '✗' : '-'
        }))
      })
    }
  } catch (e) {
    log('error', '异常', { error: String(e) })
  }
}

// 初始化
console.log('[Scheduler] started')
console.log('[Scheduler] cron: */30 * * * * (every 30min)')
console.log('[Scheduler] timezone: Asia/Shanghai')

// 确保数据库表存在
schedulerRepository.ensureTables()
// 标记为运行中
schedulerRepository.updateStatus(TYPE, true)
log('success', '已启动，每 30 分钟执行')

// 每 30 分钟执行一次
cron.schedule('*/30 * * * *', runTask, { timezone: 'Asia/Shanghai' })

// 启动时立即执行一次
console.log('[Scheduler] running initial task...')
runTask()

console.log('[Scheduler] running, press Ctrl+C to exit')

// 进程退出时标记为停止
process.on('SIGINT', () => {
  console.log('\n[Scheduler] 收到退出信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE, false)
  log('success', '已停止')
  process.exit(0)
})

process.on('SIGTERM', () => {
  console.log('\n[Scheduler] 收到终止信号，正在关闭...')
  schedulerRepository.updateStatus(TYPE, false)
  log('success', '已停止')
  process.exit(0)
})
