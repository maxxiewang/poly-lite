/**
 * 独立运行的调度器脚本
 * 用于 PM2 管理的场景
 * 
 * 如果需要前端控制，请使用 /scheduler 页面
 */
import cron from 'node-cron'
import { runAutoCollect } from './auto-collect'

console.log('🎯 定时采集调度器启动')
console.log('⏰ 规则: 每 30 分钟执行一次')
console.log('📍 范围: 未来 60 分钟内开始的比赛')
console.log('🕐 时区: Asia/Shanghai (北京时间)')
console.log('💡 提示: 如需前端控制，访问 /scheduler 页面\n')

// 每 30 分钟执行一次
cron.schedule('*/30 * * * *', async () => {
  console.log(`\n⏰ 定时任务触发 - ${new Date().toLocaleString('zh-CN')}`)

  try {
    await runAutoCollect()
  } catch (error) {
    console.error('❌ 任务执行失败:', error)
  }
}, {
  timezone: 'Asia/Shanghai'
})

// 启动时立即执行一次
console.log('🚀 启动时立即执行一次...\n')
runAutoCollect().catch(console.error)

console.log('\n✅ 调度器运行中，按 Ctrl+C 退出\n')
