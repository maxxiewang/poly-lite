/**
 * 测试 Analytics 排行榜 API
 * API: https://polymarketanalytics.com/api/traders-tag-performance
 */

const API_URL = 'https://polymarketanalytics.com/api/traders-tag-performance'

// 项目中定义的主要市场类型
const MARKET_TYPES = [
  'NBA', // 美国职业篮球联赛
  'NFL', // 美国职业橄榄球联赛
  'CFB', // 美国大学橄榄球
  'NCAA', // 美国大学篮球
  'NHL', // 美国国家冰球联盟
  'MLB', // 美国职业棒球大联盟
  'Soccer', // 足球
  'MMA', // 综合格斗
  'Boxing', // 拳击
  'Tennis', // 网球
  'Golf', // 高尔夫
  'F1', // 一级方程式赛车
  'Esports', // 电子竞技
  'Sports',
  'Premier League',
  'league of legends',
  'EPL',
  'Tennis'
]

// 重试配置
const MAX_RETRIES = 3
const RETRY_DELAY = 2000

async function testLeaderboardAPI(marketType, retryCount = 0) {
  const payload = {
    sortColumn: 'overall_gain',
    sortDirection: 'DESC',
    tag: marketType,
    minTotalPositions: 20,
    minActivePositions: 0,
    minPnL: 1000,
    minWinRate: 30,
  }

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      throw new Error(`API 返回 ${response.status}`)
    }

    const result = await response.json()
    const data = result.data || []
    return { success: true, count: data.length }
  } catch (error) {
    if (retryCount < MAX_RETRIES) {
      console.log(`  ⏳ ${marketType} 第 ${retryCount + 1} 次失败，${RETRY_DELAY / 1000} 秒后重试...`)
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY))
      return testLeaderboardAPI(marketType, retryCount + 1)
    }
    return { success: false, count: 0, error: error.message }
  }
}

// 批量测试所有市场类型
async function testAllMarkets() {
  console.log('='.repeat(60))
  console.log('Analytics 排行榜 API 数据量统计')
  console.log('='.repeat(60))
  console.log()

  const results = []
  let totalCount = 0
  let successCount = 0

  for (const market of MARKET_TYPES) {
    const result = await testLeaderboardAPI(market)
    results.push({ market, ...result })

    if (result.success) {
      totalCount += result.count
      successCount++
      console.log(`✅ ${market.padEnd(10)} ${result.count.toString().padStart(4)} 条`)
    } else {
      console.log(`❌ ${market.padEnd(10)} 失败: ${result.error}`)
    }

    await new Promise((resolve) => setTimeout(resolve, 500))
  }

  console.log()
  console.log('='.repeat(60))
  console.log('汇总统计')
  console.log('='.repeat(60))
  console.log(`成功市场: ${successCount}/${MARKET_TYPES.length}`)
  console.log(`总数据量: ${totalCount} 条`)
  console.log('='.repeat(60))
}

testAllMarkets()
