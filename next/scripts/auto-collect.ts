/**
 * 自动采集脚本
 * 数据流程：
 * 1. 同步比赛列表 (POST /api/events/sync)
 * 2. 获取未来 60 分钟内的比赛
 * 3. 对每场比赛采集持仓和用户画像
 */

const API_BASE = 'http://localhost:3000/api'

// 执行结果（用于返回给调度器记录）
export interface CollectResult {
  syncEvents: { saved: number; error?: string }
  upcomingCount: number
  events: Array<{
    eventId: string
    title: string
    success: boolean
    positions?: number
    users?: { success: number; fail: number }
    error?: string
  }>
  summary: { total: number; success: number; fail: number }
}

/**
 * 步骤 1: 同步比赛列表
 */
async function syncEvents() {
  console.log('📡 同步比赛列表...')
  const res = await fetch(`${API_BASE}/events/sync?event_type=endingSoon&min_volume=10000`, {
    method: 'POST'
  })

  if (!res.ok) {
    throw new Error(`同步失败: ${res.status}`)
  }

  const data = await res.json()
  console.log(`✅ 同步成功: ${data.saved} 场比赛`)
  return data
}

/**
 * 步骤 2: 获取未来 N 分钟内开始的比赛
 */
async function getUpcomingEvents(minutesAhead: number) {
  const res = await fetch(`${API_BASE}/events`)
  const data = await res.json()

  const now = new Date()
  const future = new Date(now.getTime() + minutesAhead * 60 * 1000)

  const upcoming = data.events.filter((event: any) => {
    if (!event.enddate) return false
    const eventTime = new Date(event.enddate.replace(' ', 'T') + 'Z')
    return eventTime > now && eventTime <= future
  })

  console.log(`📋 找到 ${upcoming.length} 场未来 ${minutesAhead} 分钟内的比赛`)
  return upcoming
}

/**
 * 步骤 3: 采集单场比赛数据
 */
async function collectEvent(eventId: string, title: string) {
  console.log(`\n🎯 采集比赛: ${title}`)

  try {
    // 3.1 同步持仓
    console.log('  ├─ 同步持仓...')
    const syncRes = await fetch(`${API_BASE}/events/${eventId}/sync-positions`, {
      method: 'POST'
    })

    if (!syncRes.ok) {
      console.error(`  └─ ❌ 同步持仓失败: ${syncRes.status}`)
      return { success: false, step: 'sync-positions' }
    }

    const syncData = await syncRes.json()
    console.log(`  ├─ ✅ 持仓: ${syncData.saved} 条`)

    // 3.2 采集用户画像
    console.log('  ├─ 采集用户画像...')
    const collectRes = await fetch(`${API_BASE}/events/${eventId}/collect-top-holders?limit=20`, {
      method: 'POST'
    })

    if (!collectRes.ok) {
      console.error(`  └─ ❌ 采集失败: ${collectRes.status}`)
      return { success: false, step: 'collect-holders' }
    }

    const collectData = await collectRes.json()
    console.log(`  └─ ✅ 用户: ${collectData.success_count}/${collectData.success_count + collectData.fail_count}`)

    return { success: true, syncData, collectData }
  } catch (error) {
    console.error(`  └─ ❌ 异常:`, error)
    return { success: false, error: String(error) }
  }
}

/**
 * 主任务
 * 返回详细的执行结果，用于记录到数据库
 */
export async function runAutoCollect(): Promise<CollectResult> {
  console.log('\n' + '='.repeat(70))
  console.log(`🚀 自动采集任务开始 - ${new Date().toLocaleString('zh-CN')}`)
  console.log('='.repeat(70))

  const result: CollectResult = {
    syncEvents: { saved: 0 },
    upcomingCount: 0,
    events: [],
    summary: { total: 0, success: 0, fail: 0 }
  }

  try {
    // 步骤 1: 同步比赛列表
    const syncData = await syncEvents()
    result.syncEvents = { saved: syncData.saved }

    // 步骤 2: 获取未来 60 分钟内的比赛
    const upcomingEvents = await getUpcomingEvents(60)
    result.upcomingCount = upcomingEvents.length

    if (upcomingEvents.length === 0) {
      console.log('\n✅ 未来 60 分钟内没有比赛')
      return result
    }

    // 步骤 3: 串行采集每场比赛
    result.summary.total = upcomingEvents.length

    for (let i = 0; i < upcomingEvents.length; i++) {
      const event = upcomingEvents[i]
      console.log(`\n[${i + 1}/${upcomingEvents.length}] ${event.title}`)
      console.log(`   开始时间: ${event.enddate}`)

      const collectResult = await collectEvent(event.event_id, event.title)

      // 记录每场比赛的结果
      result.events.push({
        eventId: event.event_id,
        title: event.title,
        success: collectResult.success,
        positions: collectResult.syncData?.saved,
        users: collectResult.collectData ? {
          success: collectResult.collectData.success_count,
          fail: collectResult.collectData.fail_count
        } : undefined,
        error: collectResult.error
      })

      if (collectResult.success) {
        result.summary.success++
      } else {
        result.summary.fail++
      }

      // 避免请求过快
      if (i < upcomingEvents.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }

    console.log('\n' + '='.repeat(70))
    console.log(`📊 采集完成: 成功 ${result.summary.success}/${result.summary.total}`)
    console.log('='.repeat(70) + '\n')

    return result

  } catch (error) {
    console.error('\n❌ 任务失败:', error)
    result.syncEvents.error = String(error)
    return result
  }
}

// 如果直接运行脚本
if (require.main === module) {
  runAutoCollect()
}
