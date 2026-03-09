/**
 * 测试 polymarketanalytics.com API 端点
 * 用于排查 HTTP 405 错误
 */

const BASE_URL = 'https://polymarketanalytics.com/api'

const testTrader = '0xa55deb06ef'

async function testEndpoint(endpoint, method, payload) {
  const url = `${BASE_URL}/${endpoint}`
  console.log(`\n📡 测试: ${method} ${url}`)
  console.log(`📦 Payload:`, JSON.stringify(payload, null, 2))

  try {
    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'Accept': 'application/json',
      },
      body: method === 'POST' ? JSON.stringify(payload) : undefined,
    })

    console.log(`📊 状态码: ${response.status} ${response.statusText}`)
    console.log(`📋 Headers:`, Object.fromEntries(response.headers.entries()))

    const text = await response.text()
    console.log(`📄 响应内容:`, text.substring(0, 500))

    try {
      const json = JSON.parse(text)
      console.log(`📦 JSON 数据:`, JSON.stringify(json, null, 2).substring(0, 500))
    } catch (e) {
      console.log(`⚠️  非 JSON 响应`)
    }

    return { status: response.status, ok: response.ok, data: text }
  } catch (error) {
    console.error(`❌ 错误:`, error.message)
    return { error: error.message }
  }
}

async function runTests() {
  console.log('='.repeat(70))
  console.log('测试 polymarketanalytics.com API 端点')
  console.log('='.repeat(70))

  const tests = [
    {
      name: 'Dashboard API (POST)',
      endpoint: 'traders-dashboard',
      method: 'POST',
      payload: { trader_id: testTrader },
    },
    {
      name: 'Dashboard API (GET)',
      endpoint: `traders-dashboard?trader_id=${testTrader}`,
      method: 'GET',
      payload: null,
    },
    {
      name: 'Positions API (POST)',
      endpoint: 'traders-positions',
      method: 'POST',
      payload: { trader_id: testTrader },
    },
    {
      name: 'Positions API (GET)',
      endpoint: `traders-positions?trader_id=${testTrader}`,
      method: 'GET',
      payload: null,
    },
  ]

  const results = []

  for (const test of tests) {
    console.log(`\n${'─'.repeat(70)}`)
    console.log(`测试: ${test.name}`)
    console.log('─'.repeat(70))

    const result = await testEndpoint(test.endpoint, test.method, test.payload)
    results.push({ ...test, result })

    await new Promise((resolve) => setTimeout(resolve, 1000))
  }

  console.log(`\n${'='.repeat(70)}`)
  console.log('测试结果汇总')
  console.log('='.repeat(70))

  for (const test of tests) {
    const status = test.result.ok ? '✅' : '❌'
    const statusCode = test.result.status || 'ERROR'
    console.log(`${status} ${test.name}: ${statusCode}`)
  }

  console.log('='.repeat(70))
}

runTests()
