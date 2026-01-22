/**
 * 测试 API-Sports 网球 API
 *
 * 文档: https://api-sports.io/documentation/tennis/v1
 * 免费额度: 100 requests/day
 *
 * 使用前需要:
 * 1. 注册 https://api-sports.io/
 * 2. 获取 API Key
 * 3. 替换下面的 API_KEY
 */

const API_KEY = 'a07ec478fe4037bae8f8f83d557d7485' // 替换为你的 API Key
const BASE_URL = 'https://v1.tennis.api-sports.io'

// 通用请求函数
async function fetchTennisAPI(endpoint, params = {}) {
  const url = new URL(`${BASE_URL}${endpoint}`)
  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.append(key, value)
  })

  console.log(`\n📡 请求: ${url.toString()}`)

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'x-apisports-key': API_KEY,
      Accept: 'application/json',
    },
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }

  const data = await response.json()

  // 显示剩余请求次数
  const remaining = response.headers.get('x-ratelimit-requests-remaining')
  if (remaining) {
    console.log(`⏳ 今日剩余请求次数: ${remaining}`)
  }

  return data
}

// 获取今天的日期 (UTC)
function getTodayUTC() {
  return new Date().toISOString().split('T')[0]
}

// 格式化比赛信息
function formatGame(game) {
  const status = game.status?.short || 'Unknown'
  const date = game.date || 'N/A'
  const player1 = game.players?.home?.name || 'TBD'
  const player2 = game.players?.away?.name || 'TBD'
  const tournament = game.league?.name || 'Unknown'

  return `  [${status}] ${player1} vs ${player2}
    🏆 ${tournament}
    📅 ${date}`
}

// 测试1: 获取 ATP 赛事 (league_id = 1 是 ATP)
async function testATPGames() {
  console.log('\n' + '='.repeat(60))
  console.log('🎾 ATP 赛事 (男子)')
  console.log('='.repeat(60))

  try {
    // 获取今天的 ATP 比赛
    const today = getTodayUTC()
    const data = await fetchTennisAPI('/games', {
      date: today,
      league_id: 1, // ATP
    })

    if (data.errors && Object.keys(data.errors).length > 0) {
      console.log('❌ 错误:', JSON.stringify(data.errors))
      return
    }

    const games = data.response || []
    console.log(`\n📊 找到 ${games.length} 场 ATP 比赛 (${today})`)

    if (games.length > 0) {
      // 只显示前 5 场
      games.slice(0, 5).forEach((game, i) => {
        console.log(`\n${i + 1}. ${formatGame(game)}`)
      })
      if (games.length > 5) {
        console.log(`\n... 还有 ${games.length - 5} 场比赛`)
      }
    }
  } catch (error) {
    console.error('❌ ATP 请求失败:', error.message)
  }
}

// 测试2: 获取 WTA 赛事 (league_id = 2 是 WTA)
async function testWTAGames() {
  console.log('\n' + '='.repeat(60))
  console.log('🎾 WTA 赛事 (女子)')
  console.log('='.repeat(60))

  try {
    const today = getTodayUTC()
    const data = await fetchTennisAPI('/games', {
      date: today,
      league_id: 2, // WTA
    })

    if (data.errors && Object.keys(data.errors).length > 0) {
      console.log('❌ 错误:', JSON.stringify(data.errors))
      return
    }

    const games = data.response || []
    console.log(`\n📊 找到 ${games.length} 场 WTA 比赛 (${today})`)

    if (games.length > 0) {
      games.slice(0, 5).forEach((game, i) => {
        console.log(`\n${i + 1}. ${formatGame(game)}`)
      })
      if (games.length > 5) {
        console.log(`\n... 还有 ${games.length - 5} 场比赛`)
      }
    }
  } catch (error) {
    console.error('❌ WTA 请求失败:', error.message)
  }
}

// 测试3: 获取所有可用的联赛/赛事
async function testLeagues() {
  console.log('\n' + '='.repeat(60))
  console.log('📋 可用的网球联赛/赛事列表')
  console.log('='.repeat(60))

  try {
    const data = await fetchTennisAPI('/leagues')

    if (data.errors && Object.keys(data.errors).length > 0) {
      console.log('❌ 错误:', JSON.stringify(data.errors))
      return
    }

    const leagues = data.response || []
    console.log(`\n📊 共 ${leagues.length} 个联赛/赛事`)

    // 显示前 10 个
    leagues.slice(0, 10).forEach((league, i) => {
      console.log(`  ${i + 1}. [ID: ${league.id}] ${league.name} (${league.type || 'N/A'})`)
    })
    if (leagues.length > 10) {
      console.log(`  ... 还有 ${leagues.length - 10} 个`)
    }
  } catch (error) {
    console.error('❌ 联赛列表请求失败:', error.message)
  }
}

// 测试4: 查看 API 状态
async function testStatus() {
  console.log('\n' + '='.repeat(60))
  console.log('📊 API 状态')
  console.log('='.repeat(60))

  try {
    const data = await fetchTennisAPI('/status')
    console.log('\n状态信息:')
    console.log(JSON.stringify(data, null, 2))
  } catch (error) {
    console.error('❌ 状态请求失败:', error.message)
  }
}

// 主函数
async function main() {
  console.log('🎾 API-Sports 网球 API 测试')
  console.log('='.repeat(60))

  if (API_KEY === 'YOUR_API_KEY_HERE') {
    console.log('\n⚠️  请先设置 API_KEY!')
    console.log('   1. 访问 https://api-sports.io/ 注册账号')
    console.log('   2. 获取 API Key')
    console.log('   3. 替换脚本中的 API_KEY 变量')
    console.log('\n💡 免费账户每天有 100 次请求额度')
    return
  }

  // 依次测试各个接口
  await testStatus()
  await testLeagues()
  await testATPGames()
  await testWTAGames()

  console.log('\n' + '='.repeat(60))
  console.log('✅ 测试完成')
  console.log('='.repeat(60))
}

main().catch(console.error)
