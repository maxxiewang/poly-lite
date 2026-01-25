/**
 * 测试 /holders 接口
 * 这个接口可以按 market (conditionId) 查询所有持仓者
 */

const BASE_URL = 'https://data-api.polymarket.com'

// 从之前的测试数据中获取的 conditionId
const TEST_CONDITION_ID = '0x2f8c5c2c688bb710bcd4fc3bacb38fe75b22c0a4cd413290aea330d962f8a1a0'

async function testHoldersApi() {
  console.log('='.repeat(80))
  console.log('🧪 测试 /holders 接口（按 conditionId 查询所有持仓者）')
  console.log('='.repeat(80))
  
  const url = `${BASE_URL}/holders?market=${TEST_CONDITION_ID}&limit=20`
  console.log(`📡 请求: ${url}`)
  
  try {
    const response = await fetch(url, { 
      signal: AbortSignal.timeout(30000),
      headers: { 'Accept': 'application/json' }
    })
    
    console.log(`📊 HTTP Status: ${response.status}`)
    
    if (!response.ok) {
      const text = await response.text()
      console.log(`❌ 请求失败: ${text}`)
      return null
    }
    
    const data = await response.json()
    
    console.log(`📦 返回数据类型: ${typeof data}`)
    console.log(`📦 是否数组: ${Array.isArray(data)}`)
    
    if (Array.isArray(data)) {
      console.log(`✅ 返回数组，共 ${data.length} 条记录`)
      
      if (data.length > 0) {
        // 检查数据结构
        const first = data[0]
        console.log('\n📋 数据结构:')
        console.log(`  - 顶层 keys: ${Object.keys(first).join(', ')}`)
        
        if (first.holders && Array.isArray(first.holders)) {
          console.log(`  - holders 数组长度: ${first.holders.length}`)
          if (first.holders.length > 0) {
            console.log(`  - holder keys: ${Object.keys(first.holders[0]).join(', ')}`)
            console.log('\n📋 前3个 holder:')
            first.holders.slice(0, 3).forEach((h, i) => {
              console.log(`  ${i + 1}. ${h.proxyWallet?.slice(0, 10)}... | amount: ${h.amount} | name: ${h.name || 'N/A'}`)
            })
          }
        } else {
          console.log('\n📋 第一条记录:')
          console.log(JSON.stringify(first, null, 2))
        }
      }
      return data
    } else if (typeof data === 'object') {
      console.log(`📦 返回对象，keys: ${Object.keys(data).join(', ')}`)
      console.log(JSON.stringify(data, null, 2).slice(0, 1000))
      return data
    }
  } catch (error) {
    console.log(`❌ 请求异常: ${error.message}`)
    return null
  }
}

async function testTradesApiByEvent() {
  console.log('\n' + '='.repeat(80))
  console.log('🧪 测试 /trades 接口（按 eventId 查询，不传 user）')
  console.log('='.repeat(80))
  
  const url = `${BASE_URL}/trades?eventId=56130&limit=10`
  console.log(`📡 请求: ${url}`)
  
  try {
    const response = await fetch(url, { 
      signal: AbortSignal.timeout(30000),
      headers: { 'Accept': 'application/json' }
    })
    
    console.log(`📊 HTTP Status: ${response.status}`)
    
    if (!response.ok) {
      const text = await response.text()
      console.log(`❌ 请求失败: ${text}`)
      return null
    }
    
    const data = await response.json()
    
    if (Array.isArray(data)) {
      console.log(`✅ 返回数组，共 ${data.length} 条记录`)
      if (data.length > 0) {
        console.log('\n📋 第一条交易记录:')
        console.log(JSON.stringify(data[0], null, 2))
      }
      return data
    }
  } catch (error) {
    console.log(`❌ 请求异常: ${error.message}`)
    return null
  }
}

async function main() {
  console.log('🚀 测试 Polymarket Data API - /holders 和 /trades')
  
  const holdersResult = await testHoldersApi()
  const tradesResult = await testTradesApiByEvent()
  
  console.log('\n' + '='.repeat(80))
  console.log('📊 测试结果汇总')
  console.log('='.repeat(80))
  console.log(`/holders (按 conditionId): ${holdersResult !== null ? '✅ 成功' : '❌ 失败'}`)
  console.log(`/trades (只传 eventId): ${tradesResult !== null ? '✅ 成功' : '❌ 失败'}`)
  
  if (holdersResult !== null) {
    console.log('\n💡 /holders 接口可以按 market(conditionId) 查询所有持仓者，不需要传 user')
    console.log('   但需要先通过 Gamma API 获取 event 的 markets/conditionIds')
  }
}

main().catch(console.error)
