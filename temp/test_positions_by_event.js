/**
 * 测试 /positions 接口是否支持只传 eventId 不传 user
 * 
 * 根据 API 文档：
 * - user: required
 * - eventId: integer[] (可选，与 market 互斥)
 * 
 * 测试目标：验证 eventId 是否可以单独使用
 */

const BASE_URL = 'https://data-api.polymarket.com'

// 测试用的 eventId（从之前的数据中获取）
const TEST_EVENT_ID = '56130'  // NHL: Maple Leafs vs. Sabres

async function testPositionsByEventOnly() {
  console.log('='.repeat(80))
  console.log('🧪 测试1: 只传 eventId，不传 user')
  console.log('='.repeat(80))
  
  const url = `${BASE_URL}/positions?eventId=${TEST_EVENT_ID}&limit=10`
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
        console.log('\n📋 第一条记录示例:')
        console.log(JSON.stringify(data[0], null, 2))
      }
      return data
    } else {
      console.log('📦 返回对象:', Object.keys(data))
      return data
    }
  } catch (error) {
    console.log(`❌ 请求异常: ${error.message}`)
    return null
  }
}

async function testPositionsWithUserAndEvent() {
  console.log('\n' + '='.repeat(80))
  console.log('🧪 测试2: 同时传 user 和 eventId')
  console.log('='.repeat(80))
  
  const testUser = '0x5B6e9bce6D8a533017E7f16987C9854C5dA955B9'
  const url = `${BASE_URL}/positions?user=${testUser}&eventId=${TEST_EVENT_ID}&limit=10`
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
        console.log('\n📋 第一条记录示例:')
        console.log(JSON.stringify(data[0], null, 2))
      }
      return data
    } else {
      console.log('📦 返回对象:', Object.keys(data))
      return data
    }
  } catch (error) {
    console.log(`❌ 请求异常: ${error.message}`)
    return null
  }
}

async function testHoldersByMarket() {
  console.log('\n' + '='.repeat(80))
  console.log('🧪 测试3: /holders 接口（按 market/conditionId 查询）')
  console.log('='.repeat(80))
  
  // 先获取 event 的 markets
  const gammaUrl = `https://gamma-api.polymarket.com/events/${TEST_EVENT_ID}`
  console.log(`📡 获取 markets: ${gammaUrl}`)
  
  try {
    const gammaRes = await fetch(gammaUrl, { headers: { 'Accept': 'application/json' } })
    if (!gammaRes.ok) {
      console.log('❌ 获取 markets 失败')
      return null
    }
    
    const eventData = await gammaRes.json()
    const markets = eventData.markets || []
    
    if (markets.length === 0) {
      console.log('❌ 该事件没有 markets')
      return null
    }
    
    const conditionId = markets[0].conditionId
    console.log(`📋 使用第一个 market conditionId: ${conditionId}`)
    
    const holdersUrl = `${BASE_URL}/holders?market=${conditionId}&limit=10`
    console.log(`📡 请求: ${holdersUrl}`)
    
    const response = await fetch(holdersUrl, { 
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
        console.log('\n📋 第一条记录示例:')
        console.log(JSON.stringify(data[0], null, 2))
      }
      return data
    } else {
      console.log('📦 返回对象:', Object.keys(data))
      if (data.holders) {
        console.log(`✅ holders 数组，共 ${data.holders.length} 条记录`)
      }
      return data
    }
  } catch (error) {
    console.log(`❌ 请求异常: ${error.message}`)
    return null
  }
}

async function main() {
  console.log('🚀 开始测试 Polymarket Data API')
  console.log(`🎯 测试事件 ID: ${TEST_EVENT_ID}`)
  
  // 测试1: 只传 eventId
  const result1 = await testPositionsByEventOnly()
  
  // 测试2: 同时传 user 和 eventId
  const result2 = await testPositionsWithUserAndEvent()
  
  // 测试3: /holders 接口
  const result3 = await testHoldersByMarket()
  
  console.log('\n' + '='.repeat(80))
  console.log('📊 测试结果汇总')
  console.log('='.repeat(80))
  console.log(`测试1 (只传 eventId): ${result1 !== null ? '✅ 成功' : '❌ 失败'}`)
  console.log(`测试2 (user + eventId): ${result2 !== null ? '✅ 成功' : '❌ 失败'}`)
  console.log(`测试3 (/holders 接口): ${result3 !== null ? '✅ 成功' : '❌ 失败'}`)
  
  if (result1 === null && result3 !== null) {
    console.log('\n💡 结论: /positions 必须传 user，但可以用 /holders 按 market 查询所有持仓者')
  } else if (result1 !== null) {
    console.log('\n💡 结论: /positions 支持只传 eventId，可以直接按比赛查询所有持仓！')
  }
}

main().catch(console.error)
