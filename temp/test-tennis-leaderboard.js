/**
 * 测试 Analytics 排行榜 API
 * API: https://polymarketanalytics.com/api/traders-tag-performance
 */

const API_URL = 'https://polymarketanalytics.com/api/traders-tag-performance'

async function testLeaderboardAPI() {
  console.log('开始测试 Analytics 排行榜 API...\n')

  const payload = {
    sortColumn: 'overall_gain',
    sortDirection: 'DESC',
    tag: 'Esports', //Tennis
    minTotalPositions: 30,
    minActivePositions: 0,
    minPnL: 1000,
    minWinRate: 30,
  }

  console.log('请求参数:', JSON.stringify(payload, null, 2))
  console.log('\n发送请求...\n')

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      },
      body: JSON.stringify(payload),
    })

    console.log(`响应状态: ${response.status} ${response.statusText}\n`)

    if (!response.ok) {
      throw new Error(`API 返回 ${response.status}`)
    }

    const result = await response.json()
    const data = result.data || []

    if (data.length > 0) {
      console.log('前 5 条数据:')
      console.log('='.repeat(100))

      data.slice(0, 5).forEach((item, index) => {
        console.log(`\n[${index + 1}]`)
        console.log(`  Trader ID: ${item.trader}`)
        console.log(`  Trader Name: ${item.trader_name || 'N/A'}`)
        console.log(`  Rank: ${item.rank || 'N/A'}`)
        console.log(`  Tag: ${item.tag || 'N/A'}`)
        console.log(`  Active Positions: ${item.active_positions || 0}`)
        console.log(`  Total Positions: ${item.total_positions || 0}`)
        console.log(`  Event Count: ${item.event_ct || 0}`)
        console.log(`  Win Count: ${item.win_count || 0}`)
        console.log(`  Win Rate: ${item.win_rate || 0}%`)
        console.log(`  Win Amount: $${item.win_amount || 0}`)
        console.log(`  Loss Amount: $${item.loss_amount || 0}`)
        console.log(`  Overall Gain: $${item.overall_gain || 0}`)
        console.log(`  Total Current Value: $${item.total_current_value || 0}`)
      })

      console.log('\n' + '='.repeat(100))
      console.log('\n统计信息:')
      const totalGain = data.reduce((sum, item) => sum + (item.overall_gain || 0), 0)
      const avgWinRate = data.reduce((sum, item) => sum + (item.win_rate || 0), 0) / data.length
      console.log(`  总盈亏: $${totalGain.toFixed(2)}`)
      console.log(`  平均胜率: ${avgWinRate.toFixed(2)}%`)
      console.log(`  最高盈亏: $${Math.max(...data.map((d) => d.overall_gain || 0))}`)
      console.log(`  最低盈亏: $${Math.min(...data.map((d) => d.overall_gain || 0))}`)
    }

    console.log(`\n获取到 ${data.length} 条数据`)
    console.log('\n测试完成!')
    return data
  } catch (error) {
    console.error('请求失败:', error.message)
    throw error
  }
}

testLeaderboardAPI()
