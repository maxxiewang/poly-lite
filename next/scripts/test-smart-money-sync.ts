/**
 * 测试 SmartMoneyService 同步功能
 */
import { smartMoneyService } from '../services/smart-money-service'

async function main() {
  console.log('🚀 开始测试聪明钱同步...')
  
  // 1. 获取需要同步的比赛
  const eventsToSync = smartMoneyService.getEventsToSync()
  console.log(`📊 需要同步的比赛: ${eventsToSync.length} 场`)
  
  if (eventsToSync.length > 0) {
    console.log('前5场比赛:')
    eventsToSync.slice(0, 5).forEach(e => {
      console.log(`  - ${e.title} (${e.event_id}) - ${e.enddate}`)
    })
  }
  
  // 2. 获取聪明钱用户
  const smartUsers = smartMoneyService.getSmartUsers(65)
  console.log(`\n👥 聪明钱用户: ${smartUsers.length} 人`)
  
  if (smartUsers.length > 0) {
    console.log('前5个用户:')
    smartUsers.slice(0, 5).forEach(u => {
      console.log(`  - ${u.trader_id.slice(0, 10)}... (score: ${u.smart_score}, market: ${u.market})`)
    })
  }
  
  // 3. 执行同步（如果有比赛需要同步）
  if (eventsToSync.length > 0 && smartUsers.length > 0) {
    console.log('\n⏳ 执行同步任务...')
    const result = await smartMoneyService.syncSmartMoneyPositions()
    console.log('\n✅ 同步完成:')
    console.log(`  - 比赛数: ${result.eventsCount}`)
    console.log(`  - 用户数: ${result.usersCount}`)
    console.log(`  - 持仓数: ${result.positionsCount}`)
    console.log(`  - 耗时: ${result.duration}ms`)
  } else {
    console.log('\n⚠️ 没有需要同步的数据')
  }
  
  // 4. 获取汇总数据
  const summary = smartMoneyService.getAllSmartMoneySummary()
  console.log(`\n📈 聪明钱汇总: ${summary.length} 场比赛有聪明钱持仓`)
  
  if (summary.length > 0) {
    console.log('前5场:')
    summary.slice(0, 5).forEach(s => {
      console.log(`  - event ${s.event_id}: ${s.smart_count}人, $${Math.round(s.total_value)}, 方向: ${s.directions}`)
    })
  }
}

main().catch(console.error)
