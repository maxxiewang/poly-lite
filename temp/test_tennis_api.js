/**
 * 从 ESPN API 获取网球赛程并保存为本地 JSON 文件
 * ESPN API 是免费且无需认证的
 */

const fs = require('fs')
const path = require('path')

// ============== 配置区 ==============
// 设置要查询的日期，格式: YYYYMMDD
// 留空或设为 null 则使用今天的日期
const TARGET_DATE = '20250122'
// ====================================

// 获取今天的日期 (YYYYMMDD)
function getToday() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}${month}${day}`
}

// 确保目录存在
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

// ESPN API - 获取网球赛程
async function fetchESPNTennis(date) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard?dates=${date}`

  console.log(`📡 ESPN ATP: ${url}`)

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

// ESPN API - 获取 WTA 赛程
async function fetchESPNWTA(date) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard?dates=${date}`

  console.log(`📡 ESPN WTA: ${url}`)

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

async function main() {
  const date = TARGET_DATE || getToday()

  console.log(`🎾 获取 ${date} 的网球赛程...\n`)

  try {
    // 并行请求 ATP 和 WTA
    const [atpData, wtaData] = await Promise.all([fetchESPNTennis(date), fetchESPNWTA(date)])

    // 保存到 api_responses 目录
    const outputDir = path.join(__dirname, 'api_responses')
    ensureDir(outputDir)

    // 保存 ATP 数据
    const atpFilename = `espn_atp_${date}.json`
    const atpFilepath = path.join(outputDir, atpFilename)
    fs.writeFileSync(atpFilepath, JSON.stringify(atpData, null, 2), 'utf-8')
    console.log(`✅ ATP 保存成功: ${atpFilepath}`)

    // 保存 WTA 数据
    const wtaFilename = `espn_wta_${date}.json`
    const wtaFilepath = path.join(outputDir, wtaFilename)
    fs.writeFileSync(wtaFilepath, JSON.stringify(wtaData, null, 2), 'utf-8')
    console.log(`✅ WTA 保存成功: ${wtaFilepath}`)

    // 显示统计信息
    const atpEvents = atpData.events || []
    const wtaEvents = wtaData.events || []
    console.log(`\n📊 ATP: ${atpEvents.length} 场比赛`)
    console.log(`📊 WTA: ${wtaEvents.length} 场比赛`)

    // 显示 ATP 比赛
    if (atpEvents.length > 0) {
      console.log('\n🎾 ATP 比赛:')
      atpEvents.slice(0, 5).forEach((event, i) => {
        const name = event.name || event.shortName || 'Unknown'
        const status = event.status?.type?.description || 'N/A'
        const startTime = event.date || 'N/A'
        console.log(`  ${i + 1}. ${name}`)
        console.log(`     状态: ${status} | 时间: ${startTime}`)
      })
      if (atpEvents.length > 5) {
        console.log(`     ... 还有 ${atpEvents.length - 5} 场`)
      }
    }

    // 显示 WTA 比赛
    if (wtaEvents.length > 0) {
      console.log('\n🎾 WTA 比赛:')
      wtaEvents.slice(0, 5).forEach((event, i) => {
        const name = event.name || event.shortName || 'Unknown'
        const status = event.status?.type?.description || 'N/A'
        const startTime = event.date || 'N/A'
        console.log(`  ${i + 1}. ${name}`)
        console.log(`     状态: ${status} | 时间: ${startTime}`)
      })
      if (wtaEvents.length > 5) {
        console.log(`     ... 还有 ${wtaEvents.length - 5} 场`)
      }
    }
  } catch (error) {
    console.error('❌ 请求失败:', error.message)
  }
}

main()
