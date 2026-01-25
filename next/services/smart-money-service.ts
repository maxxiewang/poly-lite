import { eventRepository, Event } from '@/database/repositories/event-repository'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { smartMoneyPositionRepository, SmartMoneyPosition } from '@/database/repositories/smart-money-position-repository'
import { checkpoint } from '@/database/db'

const DATA_API_BASE = 'https://data-api.polymarket.com'
const POSITIONS_PAGE_SIZE = 500
const MAX_POSITIONS_LIMIT = 5000

interface ApiPosition {
  proxyWallet: string
  asset: string
  conditionId: string
  size: number
  avgPrice: number
  initialValue: number
  currentValue: number
  cashPnl: number
  title: string
  slug: string
  eventId: string
  outcome: string
  outcomeIndex: number
  endDate: string
}

interface SmartUser {
  trader_id: string
  smart_score: number
  market: string
}

export class SmartMoneyService {
  /**
   * 获取需要同步的比赛列表
   * 根据抓取频率策略筛选
   */
  getEventsToSync(): Event[] {
    const now = Date.now()
    const allEvents = eventRepository.getAllSportsEvents()
    
    return allEvents.filter(event => {
      if (!event.enddate) return false
      
      const startTime = new Date(event.enddate).getTime()
      const lastSync = event.last_sync_at ? new Date(event.last_sync_at).getTime() : 0
      const timeSinceSync = now - lastSync
      
      // 开赛超过 3 小时 → 停止抓取
      if (now > startTime + 3 * 60 * 60 * 1000) {
        return false
      }
      
      // 比赛进行中（开赛后 3 小时内）→ 每 5 分钟
      if (now >= startTime) {
        return timeSinceSync >= 5 * 60 * 1000
      }
      
      // 赛前 1 小时内 → 每 15 分钟
      if (now >= startTime - 1 * 60 * 60 * 1000) {
        return timeSinceSync >= 15 * 60 * 1000
      }
      
      // 赛前超过 1 小时 → 不抓取
      return false
    })
  }

  /**
   * 获取聪明钱用户列表
   */
  getSmartUsers(minScore: number = 70): SmartUser[] {
    const profiles = userSportsProfileRepository.getAllSportsProfiles({
      minScore
    })
    
    // 去重，同一个 trader_id 可能在多个市场有记录
    const userMap = new Map<string, SmartUser>()
    for (const p of profiles) {
      const existing = userMap.get(p.trader_id)
      if (!existing || p.smart_score > existing.smart_score) {
        userMap.set(p.trader_id, {
          trader_id: p.trader_id,
          smart_score: p.smart_score,
          market: p.market
        })
      }
    }
    
    return Array.from(userMap.values())
  }

  /**
   * 获取用户的所有持仓
   */
  async fetchUserPositions(userAddress: string): Promise<ApiPosition[]> {
    const allPositions: ApiPosition[] = []
    let offset = 0

    while (true) {
      const url = `${DATA_API_BASE}/positions?user=${userAddress}&limit=${POSITIONS_PAGE_SIZE}&offset=${offset}`
      
      try {
        const response = await fetch(url, { 
          signal: AbortSignal.timeout(30000),
          headers: { 'Accept': 'application/json' }
        })
        
        if (!response.ok) {
          console.error(`[SmartMoney] 获取持仓失败 ${userAddress}: HTTP ${response.status}`)
          break
        }
        
        const data = await response.json()
        const positions = Array.isArray(data) ? data : (data.positions || [])
        
        if (positions.length === 0) break
        
        allPositions.push(...positions)
        
        if (positions.length < POSITIONS_PAGE_SIZE) break
        
        offset += POSITIONS_PAGE_SIZE
        
        if (allPositions.length >= MAX_POSITIONS_LIMIT) {
          console.warn(`[SmartMoney] 用户 ${userAddress} 持仓超过限制，停止获取`)
          break
        }
      } catch (error) {
        console.error(`[SmartMoney] 获取持仓异常 ${userAddress}:`, error)
        break
      }
    }

    return allPositions
  }

  /**
   * 过滤出目标比赛的持仓
   */
  filterPositionsForEvents(positions: ApiPosition[], events: Event[]): ApiPosition[] {
    const eventIds = new Set(events.map(e => e.event_id))
    const slugPrefixes = events
      .filter(e => e.slug)
      .map(e => {
        // 从 slug 提取前缀，如 nba-lal-bos-2026-01-25 → nba-lal-bos
        const parts = e.slug!.split('-')
        if (parts.length >= 3) {
          return parts.slice(0, 3).join('-')
        }
        return e.slug!
      })

    return positions.filter(pos => {
      // 优先匹配 eventId
      if (eventIds.has(pos.eventId)) return true
      
      // 其次匹配 slug 前缀
      if (pos.slug) {
        for (const prefix of slugPrefixes) {
          if (pos.slug.startsWith(prefix)) return true
        }
      }
      
      return false
    })
  }

  /**
   * 识别市场类型
   */
  identifyMarketType(slug: string): string {
    if (!slug) return 'Unknown'
    const prefix = slug.split('-')[0]?.toLowerCase()
    const marketMap: Record<string, string> = {
      'nba': 'NBA',
      'nfl': 'NFL',
      'nhl': 'NHL',
      'mlb': 'MLB',
      'cfb': 'CFB',
      'soccer': 'Soccer',
      'mma': 'MMA',
      'ufc': 'UFC'
    }
    return marketMap[prefix] || 'Sports'
  }

  /**
   * 执行同步任务
   */
  async syncSmartMoneyPositions(): Promise<{
    eventsCount: number
    usersCount: number
    positionsCount: number
    duration: number
  }> {
    const startTime = Date.now()
    
    // 1. 初始化表
    smartMoneyPositionRepository.initTable()
    
    // 2. 获取需要同步的比赛
    const eventsToSync = this.getEventsToSync()
    if (eventsToSync.length === 0) {
      console.log('[SmartMoney] 没有需要同步的比赛')
      return { eventsCount: 0, usersCount: 0, positionsCount: 0, duration: 0 }
    }
    
    console.log(`[SmartMoney] 需要同步 ${eventsToSync.length} 场比赛`)
    
    // 3. 获取聪明钱用户
    const smartUsers = this.getSmartUsers(55)
    console.log(`[SmartMoney] 聪明钱用户 ${smartUsers.length} 人`)
    
    if (smartUsers.length === 0) {
      console.log('[SmartMoney] 没有聪明钱用户')
      return { eventsCount: eventsToSync.length, usersCount: 0, positionsCount: 0, duration: 0 }
    }
    
    // 4. 遍历用户，获取持仓
    const allSmartPositions: SmartMoneyPosition[] = []
    let processedUsers = 0
    
    for (const user of smartUsers) {
      try {
        const positions = await this.fetchUserPositions(user.trader_id)
        const targetPositions = this.filterPositionsForEvents(positions, eventsToSync)
        
        for (const pos of targetPositions) {
          if (pos.currentValue > 0) {  // 只保存有价值的持仓
            allSmartPositions.push({
              event_id: pos.eventId,
              trader_id: pos.proxyWallet,
              asset: pos.asset,
              condition_id: pos.conditionId,
              outcome: pos.outcome,
              outcome_index: pos.outcomeIndex,
              size: pos.size,
              current_value: pos.currentValue,
              initial_value: pos.initialValue,
              cash_pnl: pos.cashPnl,
              smart_score: user.smart_score,
              market_type: this.identifyMarketType(pos.slug)
            })
          }
        }
        
        processedUsers++
        
        // 每处理 20 个用户打印一次进度
        if (processedUsers % 20 === 0) {
          console.log(`[SmartMoney] 已处理 ${processedUsers}/${smartUsers.length} 用户，收集 ${allSmartPositions.length} 条持仓`)
        }
        
        // 添加小延迟避免请求过快
        await new Promise(resolve => setTimeout(resolve, 100))
        
      } catch (error) {
        console.error(`[SmartMoney] 处理用户 ${user.trader_id} 失败:`, error)
      }
    }
    
    // 5. 写入数据库
    const savedCount = smartMoneyPositionRepository.batchUpsert(allSmartPositions)
    checkpoint()
    
    // 6. 更新比赛的同步时间
    const now = new Date().toISOString()
    for (const event of eventsToSync) {
      eventRepository.updateSyncTime(event.event_id)
    }
    
    const duration = Date.now() - startTime
    
    console.log(`[SmartMoney] 同步完成: ${eventsToSync.length} 场比赛, ${smartUsers.length} 用户, ${savedCount} 条持仓, 耗时 ${duration}ms`)
    
    return {
      eventsCount: eventsToSync.length,
      usersCount: smartUsers.length,
      positionsCount: savedCount,
      duration
    }
  }

  /**
   * 获取比赛的聪明钱汇总（供 API 调用）
   */
  getEventSmartMoneySummary(eventIds: string[]) {
    return smartMoneyPositionRepository.getSummaryByEventIds(eventIds)
  }

  /**
   * 获取所有活跃比赛的聪明钱汇总
   */
  getAllSmartMoneySummary() {
    return smartMoneyPositionRepository.getAllActiveSummary()
  }

  /**
   * 获取某个比赛的聪明钱详情
   */
  getEventSmartMoneyDetails(eventId: string) {
    return smartMoneyPositionRepository.getByEventId(eventId)
  }
}

export const smartMoneyService = new SmartMoneyService()
