/**
 * Agent 定时任务
 * 使用方式: npx tsx scripts/agent-scheduler.ts
 */
import cron from 'node-cron'
import { runAgent } from '../agent'

// 立即执行一次
console.log('[Scheduler] Agent 启动，立即执行一次...')
runAgent().then(() => {
  console.log('[Scheduler] 首次执行完成，等待下一次调度...')
})

// 每 10 分钟执行一次
cron.schedule('*/10 * * * *', async () => {
  console.log(`\n[Scheduler] ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} 定时触发`)
  await runAgent()
})

console.log('[Scheduler] 定时任务已启动，每 10 分钟执行一次')
console.log('[Scheduler] 按 Ctrl+C 退出')

// 保持进程运行
process.on('SIGINT', () => {
  console.log('\n[Scheduler] 收到退出信号，正在关闭...')
  process.exit(0)
})
