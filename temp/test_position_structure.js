/**
 * 测试 /positions 返回的数据结构
 * 重点关注：同一个 eventId 下，用户是否会有多条持仓记录
 */

const USER_ADDRESS = '0x5B6e9bce6D8a533017E7f16987C9854C5dA955B9'

async function fetchPositions(userAddress) {
  const url = `https://data-api.polymarket.com/positions?user=${userAddress}&limit=100`
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  return await response.json()
}

async function main() {
  console.log('🚀 分析 /positions 返回的数据结构')
  
  const positions = await fetchPositions(USER_ADDRESS)
  
  if (!Array.isArray(positions) || positions.length === 0) {
    console.log('❌ 无数据')
    return
  }
  
  console.log(`\n📊 总持仓数: ${positions.length}`)
  
  // 按 eventId 分组
  const byEvent = {}
  for (const pos of positions) {
    const eventId = pos.eventId || 'unknown'
    if (!byEvent[eventId]) {
      byEvent[eventId] = []
    }
    byEvent[eventId].push(pos)
  }
  
  console.log(`📊 涉及 eventId 数量: ${Object.keys(byEvent).length}`)
  
  // 找出同一个 eventId 下有多条记录的情况
  console.log('\n' + '='.repeat(80))
  console.log('🔍 同一 eventId 下有多条持仓的情况:')
  console.log('='.repeat(80))
  
  let multiCount = 0
  for (const [eventId, posList] of Object.entries(byEvent)) {
    if (posList.length > 1) {
      multiCount++
      console.log(`\n📌 eventId: ${eventId} (${posList.length} 条记录)`)
      console.log(`   title: ${posList[0].title}`)
      
      for (const pos of posList) {
        console.log(`   ├─ conditionId: ${pos.conditionId?.slice(0, 20)}...`)
        console.log(`   │  outcome: ${pos.outcome}, outcomeIndex: ${pos.outcomeIndex}`)
        console.log(`   │  size: ${pos.size}, currentValue: ${pos.currentValue}`)
        console.log(`   │  asset: ${pos.asset?.slice(0, 20)}...`)
      }
    }
  }
  
  if (multiCount === 0) {
    console.log('✅ 没有发现同一 eventId 下有多条记录的情况')
  } else {
    console.log(`\n⚠️  共有 ${multiCount} 个 eventId 存在多条持仓记录`)
  }
  
  // 打印一条完整记录看看所有字段
  console.log('\n' + '='.repeat(80))
  console.log('📋 完整记录示例 (第一条):')
  console.log('='.repeat(80))
  console.log(JSON.stringify(positions[0], null, 2))
}

main().catch(console.error)
