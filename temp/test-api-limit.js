/**
 * 测试 polymarketanalytics.com API 的 limit 参数
 * 验证是否可以一次请求更多数据
 */

const API_URL = 'https://polymarketanalytics.com/api/traders-tag-performance'

const TEST_LIMITS = [100, 200, 500, 1000]

async function testLimit(limit) {
  const params = new URLSearchParams({
    tag: 'Overall',
    sortDirection: 'ASC',
    limit: String(limit),
    offset: '0',
    sortColumn: 'rank',
  })

  const url = `${API_URL}?${params.toString()}`
  console.log(`\n📡 测试 limit=${limit}`)
  console.log(`🔗 URL: ${url}`)

  try {
    const startTime = Date.now()
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        'Accept': 'application/json',
      },
    })
    const duration = Date.now() - startTime

    console.log(`📊 状态码: ${response.status} ${response.statusText}`)
    console.log(`⏱️  耗时: ${duration}ms`)

    if (!response.ok) {
      console.log(`❌ 请求失败`)
      return { success: false, limit, count: 0, duration }
    }

    const result = await response.json()
    const data = result.data || []
    const count = data.length

    console.log(`✅ 成功获取 ${count} 条数据`)

    if (count > 0) {
      const firstItem = data[0]
      const lastItem = data[count - 1]
      console.log(`📄 第一条: rank=${firstItem.rank}, trader=${firstItem.trader?.slice(0, 10)}...`)
      console.log(`📄 最后一条: rank=${lastItem.rank}, trader=${lastItem.trader?.slice(0, 10)}...`)
    }

    return { success: true, limit, count, duration }
  } catch (error) {
    console.error(`❌ 错误:`, error.message)
    return { success: false, limit, count: 0, duration: 0, error: error.message }
  }
}

async function runTests() {
  console.log('='.repeat(70))
  console.log('测试 polymarketanalytics.com API 的 limit 参数')
  console.log('='.repeat(70))

  const results = []

  for (const limit of TEST_LIMITS) {
    const result = await testLimit(limit)
    results.push(result)

    await new Promise((resolve) => setTimeout(resolve, 1000))
  }

  console.log(`\n${'='.repeat(70)}`)
  console.log('测试结果汇总')
  console.log('='.repeat(70))

  for (const result of results) {
    const status = result.success ? '✅' : '❌'
    const countInfo = result.success ? `${result.count} 条` : '失败'
    const durationInfo = result.duration > 0 ? `${result.duration}ms` : '-'
    console.log(`${status} limit=${result.limit.toString().padStart(4)} → ${countInfo.padStart(6)} (${durationInfo})`)
  }

  console.log('='.repeat(70))

  const successfulResults = results.filter(r => r.success)
  if (successfulResults.length > 0) {
    const maxLimit = Math.max(...successfulResults.map(r => r.limit))
    console.log(`\n💡 结论: API 支持 limit 最大值至少为 ${maxLimit}`)
    console.log(`📊 如果要获取 10000 条数据，需要调用 ${Math.ceil(10000 / maxLimit)} 次`)
  }
}

runTests()
