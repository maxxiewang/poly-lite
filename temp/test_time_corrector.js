/**
 * 测试 Tennis Time Corrector
 * 
 * 模拟从 Polymarket 获取网球比赛，然后用 ESPN API 校正时间
 */

// ============== 配置区 ==============
// 模拟 Polymarket 返回的比赛数据
const POLYMARKET_MATCHES = [
  {
    eventId: '176371',
    title: "Australian Open Women's: Nikola Bartunkova vs Belinda Bencic",
    polymarketTime: '2026-01-22T00:00:00Z',  // Polymarket 的时间（不准）
    eventDate: '2026-01-22',
  },
  // 可以添加更多比赛
]
// ====================================

// 从比赛标题中提取选手名
function extractPlayers(title) {
  const vsMatch = title.match(/:\s*(.+?)\s+vs\s+(.+?)$/i)
  if (vsMatch) {
    return [vsMatch[1].trim(), vsMatch[2].trim()]
  }
  const directMatch = title.match(/(.+?)\s+vs\s+(.+)/i)
  if (directMatch) {
    return [directMatch[1].trim(), directMatch[2].trim()]
  }
  return []
}

// 提取姓氏
function extractLastName(fullName) {
  const parts = fullName.trim().split(/\s+/)
  return parts[parts.length - 1]
}

// 选手名匹配
function playersMatch(poly, espn) {
  if (poly.length !== 2 || espn.length !== 2) return false
  const polyLastNames = poly.map(p => extractLastName(p).toLowerCase())
  const espnLastNames = espn.map(p => extractLastName(p).toLowerCase())
  const match1 = polyLastNames.every(name => 
    espnLastNames.some(eName => eName.includes(name) || name.includes(eName))
  )
  const match2 = espnLastNames.every(name => 
    polyLastNames.some(pName => pName.includes(name) || name.includes(pName))
  )
  return match1 && match2
}

// 判断 ATP/WTA
function detectTour(title) {
  const lowerTitle = title.toLowerCase()
  if (lowerTitle.includes("women's") || lowerTitle.includes('wta')) {
    return 'wta'
  }
  return 'atp'
}

// 日期转 ESPN 格式
function toESPNDate(isoDate) {
  const date = new Date(isoDate)
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}${month}${day}`
}

// 获取 ESPN 比赛
async function fetchESPNMatches(tour, date) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/tennis/${tour}/scoreboard?dates=${date}`
  console.log(`📡 ESPN: ${url}`)

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      Accept: 'application/json',
    },
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }

  const data = await response.json()
  const matches = []
  const events = data.events || []

  for (const event of events) {
    const eventName = event.name || event.shortName || 'Unknown'
    const groupings = event.groupings || []

    for (const grouping of groupings) {
      const competitions = grouping.competitions || []

      for (const comp of competitions) {
        const competitors = comp.competitors || []
        const player1 = competitors[0]?.athlete?.displayName || competitors[0]?.team?.displayName || ''
        const player2 = competitors[1]?.athlete?.displayName || competitors[1]?.team?.displayName || ''

        if (player1 && player2) {
          matches.push({
            id: comp.id,
            player1,
            player2,
            date: comp.date || comp.startDate || '',
            status: comp.status?.type?.description || 'Unknown',
            event: eventName,
            venue: comp.venue?.fullName,
            court: comp.venue?.court,
          })
        }
      }
    }
  }

  return matches
}

// 格式化时间
function formatTime(isoString) {
  if (!isoString) return 'N/A'
  const date = new Date(isoString)
  const utc = date.toISOString()
  const beijing = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  const beijingStr = `${beijing.getUTCFullYear()}-${String(beijing.getUTCMonth() + 1).padStart(2, '0')}-${String(beijing.getUTCDate()).padStart(2, '0')} ${String(beijing.getUTCHours()).padStart(2, '0')}:${String(beijing.getUTCMinutes()).padStart(2, '0')}`
  return { utc, beijing: beijingStr }
}

// 计算时间差
function calcTimeDiff(time1, time2) {
  if (!time1 || !time2) return null
  const d1 = new Date(time1)
  const d2 = new Date(time2)
  return Math.round((d2.getTime() - d1.getTime()) / 60000)
}

async function main() {
  console.log('🎾 Tennis Time Corrector 测试\n')
  console.log('=' .repeat(60))

  // ESPN 数据缓存
  const dateCache = new Map()

  for (const match of POLYMARKET_MATCHES) {
    console.log(`\n📌 处理: ${match.title}`)
    console.log(`   Polymarket 时间: ${match.polymarketTime}`)

    const tour = detectTour(match.title)
    const dateStr = toESPNDate(match.eventDate)
    const cacheKey = `${tour}-${dateStr}`

    // 获取 ESPN 数据
    if (!dateCache.has(cacheKey)) {
      const espnMatches = await fetchESPNMatches(tour, dateStr)
      dateCache.set(cacheKey, espnMatches)
      console.log(`   ESPN ${tour.toUpperCase()} ${dateStr}: ${espnMatches.length} 场比赛`)
    }

    const espnMatches = dateCache.get(cacheKey)
    const players = extractPlayers(match.title)

    if (players.length !== 2) {
      console.log('   ❌ 无法解析选手名')
      continue
    }

    console.log(`   选手: ${players[0]} vs ${players[1]}`)

    // 匹配
    let found = null
    for (const espnMatch of espnMatches) {
      const espnPlayers = [espnMatch.player1, espnMatch.player2]
      if (playersMatch(players, espnPlayers)) {
        found = espnMatch
        break
      }
    }

    if (found) {
      const polyTime = formatTime(match.polymarketTime)
      const espnTime = formatTime(found.date)
      const diff = calcTimeDiff(match.polymarketTime, found.date)

      console.log(`\n   ✅ 匹配成功!`)
      console.log(`   ESPN 选手: ${found.player1} vs ${found.player2}`)
      console.log(`   📍 场地: ${found.venue || 'N/A'} ${found.court || ''}`)
      console.log(`   📊 状态: ${found.status}`)
      console.log(`\n   ⏰ 时间对比:`)
      console.log(`      Polymarket: ${polyTime.utc} (北京 ${polyTime.beijing})`)
      console.log(`      ESPN:       ${espnTime.utc} (北京 ${espnTime.beijing})`)
      console.log(`      差异:       ${diff !== null ? diff + ' 分钟' : 'N/A'}`)

      if (diff !== null && Math.abs(diff) > 30) {
        console.log(`\n   ⚠️  时间差异超过 30 分钟，建议使用 ESPN 时间!`)
        console.log(`   🔧 校正后时间: ${found.date}`)
      }
    } else {
      console.log(`   ❌ 未在 ESPN 中找到匹配的比赛`)
    }
  }

  console.log('\n' + '='.repeat(60))
  console.log('✅ 测试完成')
}

main().catch(console.error)
