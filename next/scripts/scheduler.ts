/**
 * 独立运行的调度器脚本
 * 用于 PM2 管理的场景
 * 
 * 如果需要前端控制，请使用 /scheduler 页面
 */
import cron from 'node-cron'
import { runAutoCollect } from './auto-collect'

console.log('[Scheduler] started')
console.log('[Scheduler] cron: */30 * * * * (every 30min)')
console.log('[Scheduler] timezone: Asia/Shanghai')

// 每 30 分钟执行一次
cron.schedule('*/30 * * * *', async () => {
  console.log(`[Scheduler] triggered at ${new Date().toISOString()}`)

  try {
    await runAutoCollect()
  } catch (error) {
    console.error('[Scheduler] task failed:', error)
  }
}, {
  timezone: 'Asia/Shanghai'
})

// 启动时立即执行一次
console.log('[Scheduler] running initial task...')
runAutoCollect().catch(console.error)

console.log('[Scheduler] running, press Ctrl+C to exit')
