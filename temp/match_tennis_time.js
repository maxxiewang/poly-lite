/**
 * 从 ESPN API 获取网球比赛的正确时间
 * 用于校正 Polymarket 不准确的比赛时间
 */

const fs = require('fs')
const path = require('path')

// ============== 配置区 ==============
// 要查询的日期 (YYYYMMDD 格式)
const TARGET_DATE = '20260122'

// 要匹配的选手名（支持部分匹配）
const PLAYER_KEYWORDS = ['Bartunkova', 'Bencic']

// 赛事类型: 'atp' 或 'wta'
const TOUR_TYPE = 'wta'
// ====================================

// ESPN API 请求
async function fetchESPNTennis(tour, date) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/tennis/${tour}/scoreboard?dates=${date}`
  console.log(`📡 请求: ${url}`)

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      Accept: 'application/json',
    },
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }

  return await response.json()
}

// 从 ESPN 数据中提取所有比赛
function extractMatches(data) {
  const matches = []
  const events = data.events || []

  for (const event of events) {
    const eventName = event.name || event.shortName || 'Unknown Event'
    const groupings = event.groupings || []

    for (const grouping of groupings) {
      const groupName = grouping.grouping?.displayName || ''
      const competitions = grouping.competitions || []

      for (const comp of competitions) {
        const competitors = comp.competitors || []
        const player1 = competitors[0]?.athlete?.displayName || competitors[0]?.team?.displayName || 'TBD'
        const player2 = competitors[1]?.athlete?.displayName || competitors[1]?.team?.displayName || 'TBD'

        matches.push({
          id: comp.id,
          event: eventName,
          group: groupName,
          player1,
          player2,
          date: comp.date || comp.startDate,
          status: comp.status?.type?.description || 'Unknown',
          venue: comp.venue?.fullName || '',
          court: comp.venue?.court || '',
        })
      }
    }
  }

  return matches
}

// 匹配选手名
function findMatch(matches, keywords) {
  return matches.filter((match) => {
    const matchStr = `${match.player1} ${match.player2}`.toLowerCase()
    return keywords.every((kw) => matchStr.includes(kw.toLowerCase()))
  })
}

// 格式化时间显示
function formatTime(isoString) {
  if (!isoString) return 'N/A'
  const date = new Date(isoString)

  // UTC 时间
  const utc = date.toISOString()

  // 北京时间 (UTC+8)
  const beijing = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  const beijingStr = `${beijing.getUTCFullYear()}-${String(beijing.getUTCMonth() + 1).padStart(2, '0')}-${String(beijing.getUTCDate()).padStart(2, '0')} ${String(beijing.getUTCHours()).padStart(2, '0')}:${String(beijing.getUTCMinutes()).padStart(2, '0')}`

  return { utc, beijing: beijingStr }
}

async function main() {
  console.log(`🎾 查询 ${TOUR_TYPE.toUpperCase()} 比赛时间`)
  console.log(`📅 日期: ${TARGET_DATE}`)
  console.log(`🔍 选手关键词: ${PLAYER_KEYWORDS.join(', ')}\n`)

  try {
    const data = await fetchESPNTennis(TOUR_TYPE, TARGET_DATE)

    // 保存原始数据
    const outputDir = path.join(__dirname, 'api_responses')
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true })
    }
    const filename = `espn_${TOUR_TYPE}_${TARGET_DATE}_full.json`
    fs.writeFileSync(path.join(outputDir, filename), JSON.stringify(data, null, 2))
    console.log(`💾 原始数据已保存: ${filename}\n`)

    // 提取所有比赛
    const matches = extractMatches(data)
    console.log(`📊 共找到 ${matches.length} 场比赛\n`)

    // 匹配指定选手
    const found = findMatch(matches, PLAYER_KEYWORDS)

    if (found.length === 0) {
      console.log('❌ 未找到匹配的比赛\n')
      console.log('所有比赛列表:')
      matches.slice(0, 20).forEach((m, i) => {
        console.log(`  ${i + 1}. ${m.player1} vs ${m.player2}`)
        console.log(`     ${m.event} - ${m.group}`)
        const time = formatTime(m.date)
        console.log(`     UTC: ${time.utc}`)
        console.log(`     北京: ${time.beijing}`)
        console.log(`     状态: ${m.status}`)
        console.log()
      })
    } else {
      console.log(`✅ 找到 ${found.length} 场匹配的比赛:\n`)
      found.forEach((m, i) => {
        console.log(`${i + 1}. ${m.player1} vs ${m.player2}`)
        console.log(`   🏆 ${m.event} - ${m.group}`)
        console.log(`   📍 ${m.venue} ${m.court}`)
        const time = formatTime(m.date)
        console.log(`   ⏰ UTC: ${time.utc}`)
        console.log(`   ⏰ 北京时间: ${time.beijing}`)
        console.log(`   📊 状态: ${m.status}`)
        console.log()
      })
    }
  } catch (error) {
    console.error('❌ 请求失败:', error.message)
  }
}

main()
