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
      log('error', `[${r.runId}] 同步失败`, { error: r.syncEvents.error })
    } else if (r.upcomingCount === 0) {
      log('success', `[${r.runId}] 同步${r.syncEvents.saved}场，无待采集`)
    } else if (failed.length > 0) {
      log('error', `[${r.runId}] 采集${r.summary.success}/${r.summary.total}${aiInfo}${recommendInfo}${skipInfo}`, {
        runId: r.runId,
        failed: failed.map(e => ({ id: e.eventId.slice(0, 8), title: e.title.substring(0, 25), err: e.error })),
        aiSkipped: r.summary.aiSkipped
      })
    } else {
      log('success', `[${r.runId}] 同步${r.syncEvents.saved}，采集${r.summary.success}/${r.summary.total}${aiInfo}${recommendInfo}${skipInfo}`, {
        runId: r.runId,
        events: r.events.map(e => ({
          title: e.title.substring(0, 20),
          ai: e.aiAnalysis?.recommend ? `BET:${e.aiAnalysis.direction}` : e.aiAnalysis?.skipReason || '-'
        })),
        aiSkipped: r.summary.aiSkipped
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
