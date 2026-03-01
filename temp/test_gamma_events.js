/**
 * 测试 Polymarket Gamma API - 按 tag_id 获取比赛列表
 * API: https://gamma-api.polymarket.com/events
 * 
 * 速率限制: 100 requests / 10s
 */

const fs = require('fs')
const path = require('path')

// ============== 配置区 ==============
// 标签ID: 64=Esports, 864=Tennis, 13=Basketball, 49=Football, 745=NBA
const TAG_ID = 745

// 日期范围 (UTC ISO 格式) - 当前时间前后各12小时
// 注意：使用 end_date 筛选比赛时间（endDate 是市场关闭时间，接近比赛开始）
const now = new Date()
const HOURS = 12 * 60 * 60 * 1000  // 12小时的毫秒数
const END_DATE_MIN = new Date(now.getTime() - HOURS).toISOString()
const END_DATE_MAX = new Date(now.getTime() + HOURS).toISOString()

// 最小交易量 (设为 null 则不限制)
const VOLUME_MIN = null

// 分页大小
const LIMIT = 100
// ====================================

const BASE_URL = 'https://gamma-api.polymarket.com'

// 速率限制状态
const rateLimitState = {
  queue: [],
  maxRequests: 100,
  timeWindow: 10000
}

// 滑动窗口速率限制
async function waitForRateLimit() {
  const now = Date.now()

  rateLimitState.queue = rateLimitState.queue.filter(
    time => now - time < rateLimitState.timeWindow
  )

  if (rateLimitState.queue.length >= rateLimitState.maxRequests - 5) {
    const oldestRequest = rateLimitState.queue[0]
    const waitTime = rateLimitState.timeWindow - (now - oldestRequest) + 100
    console.log(`⏳ 速率限制等待 ${waitTime}ms...`)
    await new Promise(resolve => setTimeout(resolve, waitTime))
    return waitForRateLimit()
  }

  rateLimitState.queue.push(now)
}

// 获取事件列表（单页）
async function fetchEventsPage(tagId, endDateMin, endDateMax, volumeMin, offset) {
  await waitForRateLimit()

  const params = new URLSearchParams({
    tag_id: String(tagId),
    limit: String(LIMIT),
    offset: String(offset),
    active: 'true',
    closed: 'false',
  })

  // 使用 end_date 筛选比赛时间（endDate 是市场关闭时间，接近比赛开始）
  if (endDateMin) params.set('end_date_min', endDateMin)
  if (endDateMax) params.set('end_date_max', endDateMax)
  if (volumeMin) params.set('volume_min', String(volumeMin))

  const url = `${BASE_URL}/events?${params.toString()}`
  console.log(`📡 请求: ${url}`)

  const response = await fetch(url, {
    headers: { 'Accept': 'application/json' },
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`)
  }

  return await response.json()
}

// 获取所有事件（分页）
async function getAllEvents(tagId, endDateMin, endDateMax, volumeMin) {
  const allEvents = []
  let offset = 0
  let pageCount = 0

  while (true) {
    pageCount++
    console.log(`\n📄 第 ${pageCount} 页 (offset: ${offset})...`)

    try {
      const batch = await fetchEventsPage(tagId, endDateMin, endDateMax, volumeMin, offset)

      if (!Array.isArray(batch) || batch.length === 0) {
        console.log('✅ 没有更多数据')
        break
      }

      allEvents.push(...batch)
      console.log(`   获取 ${batch.length} 条，累计 ${allEvents.length} 条`)

      if (batch.length < LIMIT) {
        console.log('✅ 已获取全部数据')
        break
      }

      offset += LIMIT
    } catch (error) {
      console.error(`❌ 请求失败: ${error.message}`)
      break
    }
  }

  return allEvents
}

// 显示事件摘要
function displaySummary(events) {
  console.log('\n' + '='.repeat(60))
  console.log(`📊 总计: ${events.length} 个事件`)
  console.log('='.repeat(60))

  // 按标签统计
  const tagCount = {}
  events.forEach(event => {
    if (event.tags) {
      event.tags.forEach(tag => {
        tagCount[tag.label] = (tagCount[tag.label] || 0) + 1
      })
    }
  })

  console.log('\n🏷️ 标签分布:')
  Object.entries(tagCount)
    .sort((a, b) => b[1] - a[1])
    .forEach(([label, count]) => {
      console.log(`   ${label}: ${count}`)
    })

  // 显示前5个事件
  console.log('\n📋 前 5 个事件:')
  events.slice(0, 5).forEach((event, i) => {
    console.log(`\n   ${i + 1}. ${event.title}`)
    console.log(`      ID: ${event.id}`)
    console.log(`      Volume: $${(event.volume || 0).toLocaleString()}`)
    console.log(`      Start: ${event.startDate || event.startTime || 'N/A'}`)
    console.log(`      End: ${event.endDate || 'N/A'}`)
    if (event.tags) {
      console.log(`      Tags: ${event.tags.map(t => t.label).join(', ')}`)
    }
  })

  // 交易量统计
  const totalVolume = events.reduce((sum, e) => sum + (e.volume || 0), 0)
  const avgVolume = totalVolume / events.length
  console.log(`\n💰 交易量统计:`)
  console.log(`   总交易量: $${totalVolume.toLocaleString()}`)
  console.log(`   平均交易量: $${avgVolume.toLocaleString(undefined, { maximumFractionDigits: 0 })}`)
}

async function main() {
  console.log('🚀 Polymarket Gamma API 测试')
  console.log('='.repeat(60))
  console.log(`📌 Tag ID: ${TAG_ID}`)
  console.log(`📅 比赛时间范围 (endDate): ${END_DATE_MIN || '不限'} ~ ${END_DATE_MAX || '不限'}`)
  console.log(`💵 最小交易量: ${VOLUME_MIN ? '$' + VOLUME_MIN.toLocaleString() : '不限'}`)
  console.log('='.repeat(60))

  const startTime = Date.now()

  try {
    const events = await getAllEvents(TAG_ID, END_DATE_MIN, END_DATE_MAX, VOLUME_MIN)

    if (events.length === 0) {
      console.log('\n⚠️ 未找到符合条件的事件')
      return
    }

    // 显示摘要
    displaySummary(events)

    // 保存到文件
    const outputDir = path.join(__dirname, 'api_responses')
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true })
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const filename = `gamma_events_tag${TAG_ID}_${timestamp}.json`
    const filepath = path.join(outputDir, filename)

    fs.writeFileSync(filepath, JSON.stringify(events, null, 2), 'utf-8')
    console.log(`\n✅ 已保存到: ${filepath}`)

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
    console.log(`⏱️ 耗时: ${elapsed}s`)

  } catch (error) {
    console.error('\n❌ 执行失败:', error.message)
    console.error(error.stack)
  }
}

main()
