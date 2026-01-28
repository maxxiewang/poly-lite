import { eventRepository, Event } from '@/database/repositories/event-repository'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { smartMoneyPositionRepository, SmartMoneyPosition } from '@/database/repositories/smart-money-position-repository'
import { checkpoint } from '@/database/db'
import { identifyMarket } from '@/config/markets'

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

  getSmartUsers(minScore: number = 65, markets?: string[]): SmartUser[] {
    const profiles = userSportsProfileRepository.getAllSportsProfiles({
      minScore
    })

    const filteredProfiles = markets && markets.length > 0
      ? profiles.filter(p => markets.includes(p.market))
      : profiles

    return filteredProfiles.map(p => ({
      trader_id: p.trader_id,
      smart_score: p.smart_score,
      market: p.market
    }))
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
   * 执行同步任务（按市场分组处理，同一市场的比赛统一处理）
   */
  async syncSmartMoneyPositions(): Promise<{
    eventsCount: number
    usersCount: number
    positionsCount: number
    duration: number
  }> {
    const startTime = Date.now()
    const eventsToSync = this.getEventsToSync()
    if (eventsToSync.length === 0) {
      console.log('[SmartMoney] 没有需要同步的比赛')
      return { eventsCount: 0, usersCount: 0, positionsCount: 0, duration: 0 }
    }
    // 按市场分组
    const marketEventsMap = new Map<string, Event[]>()
    for (const event of eventsToSync) {
      const market = identifyMarket(event.tags || '')
      if (!market || market === 'Unknown') continue
      if (!marketEventsMap.has(market)) marketEventsMap.set(market, [])
      marketEventsMap.get(market)!.push(event)
    }
    console.log(`[SmartMoney] 需要同步 ${eventsToSync.length} 场比赛，${marketEventsMap.size} 个市场`)
    const allSmartPositions: SmartMoneyPosition[] = []
    const processedUserIds = new Set<string>()
    // 按市场逐个处理
    for (const [market, events] of Array.from(marketEventsMap.entries())) {
      const eventIds = new Set(events.map((e: Event) => e.event_id))
      const smartUsers = this.getSmartUsers(65, [market])
      if (smartUsers.length === 0) continue
      console.log(`[SmartMoney] ${market}: ${events.length} 场比赛, ${smartUsers.length} 聪明钱用户`)
      for (const user of smartUsers) {
        try {
          const positions = await this.fetchUserPositions(user.trader_id)
          // 筛选该市场所有比赛的持仓
          const marketPositions = positions.filter(p => eventIds.has(p.eventId) && p.currentValue > 0)
          for (const pos of marketPositions) {
            allSmartPositions.push({
              event_id: pos.eventId,
              trader_id: pos.proxyWallet,
              asset: pos.asset,
              condition_id: pos.conditionId,
              title: pos.title,
              outcome: pos.outcome,
              outcome_index: pos.outcomeIndex,
              size: pos.size,
              current_value: pos.currentValue,
              initial_value: pos.initialValue,
              cash_pnl: pos.cashPnl,
              smart_score: user.smart_score,
              market_type: market
            })
          }
          processedUserIds.add(user.trader_id)
          await new Promise(resolve => setTimeout(resolve, 50))
        } catch (error) {
          console.error(`[SmartMoney] 处理用户 ${user.trader_id} 失败:`, error)
        }
      }
      // 更新该市场所有比赛的同步时间
      for (const event of events) {
        eventRepository.updateSyncTime(event.event_id)
      }
    }
    const savedCount = smartMoneyPositionRepository.batchUpsert(allSmartPositions)
    checkpoint()
    const duration = Date.now() - startTime
    console.log(`[SmartMoney] 同步完成: ${eventsToSync.length} 场比赛, ${processedUserIds.size} 用户, ${savedCount} 条持仓, 耗时 ${duration}ms`)
    return {
      eventsCount: eventsToSync.length,
      usersCount: processedUserIds.size,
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

  /**
   * 按市场批量采集聪明钱持仓（供 EventDetail 页面调用）
   * 采集该市场所有即将开赛/进行中的比赛
   * @param market 市场类型（如 Soccer, NBA 等）
   */
  async syncMarketEvents(market: string): Promise<{
    eventsCount: number
    usersCount: number
    positionsCount: number
    duration: number
  }> {
    const startTime = Date.now()
    const now = Date.now()

    // 获取该市场所有即将开赛/进行中的比赛
    const allEvents = eventRepository.getAllSportsEvents()
    const marketEvents = allEvents.filter(event => {
      if (!event.enddate) return false
      const eventMarket = identifyMarket(event.tags || '')
      if (eventMarket !== market) return false

      const startTime = new Date(event.enddate).getTime()
      // 赛前 24 小时内 或 开赛后 3 小时内
      return now >= startTime - 24 * 60 * 60 * 1000 && now <= startTime + 3 * 60 * 60 * 1000
    })

    if (marketEvents.length === 0) {
      console.log(`[SmartMoney] ${market} 市场没有即将开赛的比赛`)
      return { eventsCount: 0, usersCount: 0, positionsCount: 0, duration: 0 }
    }

    const eventIds = new Set(marketEvents.map(e => e.event_id))
    
    const smartUsers = this.getSmartUsers(65, [market])
    if (smartUsers.length === 0) {
      console.log(`[SmartMoney] ${market} 市场没有聪明钱用户`)
      return { eventsCount: marketEvents.length, usersCount: 0, positionsCount: 0, duration: 0 }
    }

    console.log(`[SmartMoney] 批量采集: market=${market}, ${marketEvents.length} 场比赛, ${smartUsers.length} 聪明钱用户`)

    const allSmartPositions: SmartMoneyPosition[] = []
    const processedUserIds = new Set<string>()

    for (const user of smartUsers) {
      try {
        const positions = await this.fetchUserPositions(user.trader_id)
        
        // 筛选该市场所有比赛的持仓
        const marketPositions = positions.filter(p => eventIds.has(p.eventId) && p.currentValue > 0)
        
        for (const pos of marketPositions) {
          allSmartPositions.push({
            event_id: pos.eventId,
            trader_id: pos.proxyWallet,
            asset: pos.asset,
            condition_id: pos.conditionId,
            title: pos.title,
            outcome: pos.outcome,
            outcome_index: pos.outcomeIndex,
            size: pos.size,
            current_value: pos.currentValue,
            initial_value: pos.initialValue,
            cash_pnl: pos.cashPnl,
            smart_score: user.smart_score,
            market_type: market
          })
        }
        processedUserIds.add(user.trader_id)
        await new Promise(resolve => setTimeout(resolve, 50))
      } catch (error) {
        console.error(`[SmartMoney] 处理用户 ${user.trader_id} 失败:`, error)
      }
    }

    const savedCount = smartMoneyPositionRepository.batchUpsert(allSmartPositions)
    checkpoint()

    const duration = Date.now() - startTime
    console.log(`[SmartMoney] 批量采集完成: ${marketEvents.length} 场比赛, ${processedUserIds.size} 用户, ${savedCount} 条持仓, 耗时 ${duration}ms`)

    return {
      eventsCount: marketEvents.length,
      usersCount: processedUserIds.size,
      positionsCount: savedCount,
      duration
    }
  }
}

export const smartMoneyService = new SmartMoneyService()
