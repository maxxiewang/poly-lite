/**
 * 测试一个 event 下有多少个 markets
 * 用 Gamma API 查看 event 结构
 */

// 测试几个不同类型的 eventId
const TEST_EVENTS = [
  { id: '56130', name: 'NHL: Maple Leafs vs. Sabres' },
]

async function fetchEventMarkets(eventId) {
  const url = `https://gamma-api.polymarket.com/events/${eventId}`
  try {
    const response = await fetch(url, { 
      signal: AbortSignal.timeout(30000),
      headers: { 'Accept': 'application/json' }
    })
    if (!response.ok) return null
    return await response.json()
  } catch (e) {
    console.log(`❌ 请求失败: ${e.message}`)
    return null
  }
}

async function main() {
  console.log('🚀 分析 event 下的 markets 结构')
  
  for (const event of TEST_EVENTS) {
    console.log('\n' + '='.repeat(80))
    console.log(`📌 Event: ${event.name} (ID: ${event.id})`)
    console.log('='.repeat(80))
    
    const data = await fetchEventMarkets(event.id)
    if (!data) {
      console.log('❌ 获取失败')
      continue
    }
    
    const markets = data.markets || []
    console.log(`📊 markets 数量: ${markets.length}`)
    
    if (markets.length > 0) {
      console.log('\n📋 Markets 列表:')
      for (let i = 0; i < markets.length; i++) {
        const m = markets[i]
        console.log(`\n  ${i + 1}. ${m.question || m.title}`)
        console.log(`     conditionId: ${m.conditionId?.slice(0, 30)}...`)
        console.log(`     outcomes: ${JSON.stringify(m.outcomes)}`)
        console.log(`     groupItemTitle: ${m.groupItemTitle || 'N/A'}`)
      }
    }
  }
  
  // 额外：从数据库查一个足球比赛看看
  console.log('\n\n💡 结论:')
  console.log('- 如果一个 event 有多个 markets，用户可能在多个 market 下持仓')
  console.log('- 此时 /positions 会返回多条记录，每条对应一个 conditionId/asset')
  console.log('- 主键应该是: (event_id, trader_id, conditionId) 或 (event_id, trader_id, asset)')
}

main().catch(console.error)
