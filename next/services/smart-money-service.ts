import { eventRepository, Event } from '@/database/repositories/event-repository'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { smartMoneyPositionRepository, SmartMoneyPosition } from '@/database/repositories/smart-money-position-repository'
import { checkpoint } from '@/database/db'
import { identifyMarket } from '@/config/markets'

const DATA_API_BASE = 'https://data-api.polymarket.com'
const POSITIONS_PAGE_SIZE = 500
const MAX_POSITIONS_LIMIT = 5000
const CONCURRENT_LIMIT = 3 // 并发采集用户数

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

      // 开赛超过 4 小时 → 停止抓取
      if (now > startTime + 4 * 60 * 60 * 1000) {
        return false
      }

      // 比赛进行中（开赛后 4 小时内）→ 每 5 分钟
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
   * 获取用户的所有持仓（带限流重试）
   */
  async fetchUserPositions(userAddress: string, maxRetries: number = 3): Promise<ApiPosition[]> {
    const allPositions: ApiPosition[] = []
    let offset = 0

    while (true) {
      const url = `${DATA_API_BASE}/positions?user=${userAddress}&limit=${POSITIONS_PAGE_SIZE}&offset=${offset}`
      let retries = 0
      let success = false

      while (retries < maxRetries && !success) {
        try {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(30000),
            headers: { 'Accept': 'application/json' }
          })

          // 限流处理：429 时等待后重试
          if (response.status === 429) {
            retries++
            console.warn(`[SMART-MONEY] 限流 ${userAddress}，等待 2s 后重试 (${retries}/${maxRetries})`)
            await new Promise(r => setTimeout(r, 2000))
            continue
          }

          if (!response.ok) {
            console.error(`[SMART-MONEY] 获取持仓失败 ${userAddress}: HTTP ${response.status}`)
            break
          }

          const data = await response.json()
          const positions = Array.isArray(data) ? data : (data.positions || [])

          if (positions.length === 0) {
            success = true
            break
          }

          allPositions.push(...positions)
          success = true

          if (positions.length < POSITIONS_PAGE_SIZE) break

          offset += POSITIONS_PAGE_SIZE

          if (allPositions.length >= MAX_POSITIONS_LIMIT) {
            console.warn(`[SMART-MONEY] 用户 ${userAddress} 持仓超过限制，停止获取`)
            break
          }
        } catch (error) {
          retries++
          if (retries < maxRetries) {
            console.warn(`[SMART-MONEY] 获取持仓异常 ${userAddress}，重试 (${retries}/${maxRetries})`)
            await new Promise(r => setTimeout(r, 1000))
          } else {
            console.error(`[SMART-MONEY] 获取持仓异常 ${userAddress}:`, error)
          }
        }
      }

      if (!success) break
      if (allPositions.length >= MAX_POSITIONS_LIMIT) break
      // 检查是否已获取完所有数据
      const lastBatchSize = allPositions.length - (offset - POSITIONS_PAGE_SIZE > 0 ? offset - POSITIONS_PAGE_SIZE : 0)
      if (lastBatchSize < POSITIONS_PAGE_SIZE) break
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
    console.log(`[SMART-MONEY] 需要同步 ${eventsToSync.length} 场比赛，${marketEventsMap.size} 个市场`)
    const allSmartPositions: SmartMoneyPosition[] = []
    const processedUserIds = new Set<string>()
    // 按市场逐个处理
    for (const [market, events] of Array.from(marketEventsMap.entries())) {
      const eventIds = new Set(events.map((e: Event) => e.event_id))
      const smartUsers = this.getSmartUsers(65, [market])
      if (smartUsers.length === 0) continue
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
          console.error(`[SMART-MONEY] 处理用户 ${user.trader_id} 失败:`, error)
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
    console.log(`[SMART-MONEY] 同步完成: ${eventsToSync.length} 场比赛, ${processedUserIds.size} 用户, ${savedCount} 条持仓, 耗时 ${duration}ms`)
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

      const eventTime = new Date(event.enddate).getTime()
      // 赛前 24 小时内 或 开赛后 4 小时内
      return now >= eventTime - 24 * 60 * 60 * 1000 && now <= eventTime + 4 * 60 * 60 * 1000
    })

    if (marketEvents.length === 0) {
      return { eventsCount: 0, usersCount: 0, positionsCount: 0, duration: 0 }
    }

    const eventIds = new Set(marketEvents.map(e => e.event_id))

    const smartUsers = this.getSmartUsers(65, [market])
    if (smartUsers.length === 0) {
      return { eventsCount: marketEvents.length, usersCount: 0, positionsCount: 0, duration: 0 }
    }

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
        console.error(`[SMART-MONEY] 处理用户 ${user.trader_id} 失败:`, error)
      }
    }

    const savedCount = smartMoneyPositionRepository.batchUpsert(allSmartPositions)
    checkpoint()

    const duration = Date.now() - startTime
    console.log(`[SMART-MONEY] 批量采集完成: ${marketEvents.length} 场比赛, ${processedUserIds.size} 用户, ${savedCount} 条持仓, 耗时 ${duration}ms`)

    return {
      eventsCount: marketEvents.length,
      usersCount: processedUserIds.size,
      positionsCount: savedCount,
      duration
    }
  }

  /**
   * 监控任务：根据 monitor_config 配置采集指定联赛的聪明钱持仓
   */
  async syncMonitorMarkets(configs: Array<{ market: string; minScore: number }>): Promise<{
    eventsCount: number
    usersCount: number
    positionsCount: number
    duration: number
    markets: string[]
  }> {
    const startTime = Date.now()
    if (configs.length === 0) {
      return { eventsCount: 0, usersCount: 0, positionsCount: 0, duration: 0, markets: [] }
    }

    const now = Date.now()
    const allEvents = eventRepository.getAllSportsEvents()
    const allSmartPositions: SmartMoneyPosition[] = []
    const processedUserIds = new Set<string>()
    let totalEventsCount = 0

    // 先筛选当前窗口内有比赛的活跃联赛（前4小时 ~ 后4小时）
    const activeMarkets = new Set<string>()
    for (const event of allEvents) {
      if (!event.enddate) continue
      const eventTime = new Date(event.enddate).getTime()
      // 窗口：前4小时 ~ 后4小时
      if (now >= eventTime - 4 * 60 * 60 * 1000 && now <= eventTime + 4 * 60 * 60 * 1000) {
        const market = identifyMarket(event.tags || '')
        if (market && market !== 'Unknown') {
          activeMarkets.add(market)
        }
      }
    }

    // 只处理有比赛的活跃联赛配置
    const activeConfigs = configs.filter(c => activeMarkets.has(c.market))
    if (activeConfigs.length === 0) {
      console.log(`[MONITOR] 当前窗口内无活跃比赛，跳过采集`)
      return { eventsCount: 0, usersCount: 0, positionsCount: 0, duration: 0, markets: [] }
    }

    console.log(`[MONITOR] 活跃联赛: ${activeConfigs.map(c => c.market).join(',')}，共 ${activeConfigs.length} 个`)

    for (const config of activeConfigs) {
      const { market, minScore } = config
      // 筛选该市场的比赛：赛前 4 小时内 或 开赛后 4 小时内
      const marketEvents = allEvents.filter(event => {
        if (!event.enddate) return false
        const eventMarket = identifyMarket(event.tags || '')
        if (eventMarket !== market) return false
        const eventTime = new Date(event.enddate).getTime()
        return now >= eventTime - 4 * 60 * 60 * 1000 && now <= eventTime + 4 * 60 * 60 * 1000
      })

      if (marketEvents.length === 0) continue
      totalEventsCount += marketEvents.length

      const eventIds = new Set(marketEvents.map(e => e.event_id))
      const smartUsers = this.getSmartUsers(minScore, [market])
      if (smartUsers.length === 0) continue

      const eventIdArray = Array.from(eventIds)

      // 分批并发采集用户持仓
      for (let i = 0; i < smartUsers.length; i += CONCURRENT_LIMIT) {
        const batch = smartUsers.slice(i, i + CONCURRENT_LIMIT)
        const batchResults = await Promise.allSettled(
          batch.map(async (user) => {
            try {
              const positions = await this.fetchUserPositions(user.trader_id)
              const marketPositions = positions.filter(p => eventIds.has(p.eventId) && p.currentValue > 0)

              // 获取该用户在目标比赛中的现有持仓（用于检测平仓）
              const existingPositions = smartMoneyPositionRepository.getByTraderAndEventIds(user.trader_id, eventIdArray)
              const returnedAssets = new Set(marketPositions.map(p => `${p.eventId}|${p.asset}`))

              // 找出数据库有但 API 未返回的持仓（已平仓）
              const closedPositions = existingPositions
                .filter(p => !returnedAssets.has(`${p.event_id}|${p.asset}`))
                .map(p => ({ event_id: p.event_id, trader_id: p.trader_id, asset: p.asset }))

              if (closedPositions.length > 0) {
                smartMoneyPositionRepository.markAsClosed(closedPositions)
              }

              const userPositions: SmartMoneyPosition[] = []
              for (const pos of marketPositions) {
                userPositions.push({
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

              return { userId: user.trader_id, positions: userPositions, success: true }
            } catch (error) {
              console.error(`[MONITOR] 处理用户 ${user.trader_id} 失败:`, error)
              return { userId: user.trader_id, positions: [] as SmartMoneyPosition[], success: false }
            }
          })
        )

        // 处理批次结果
        for (const result of batchResults) {
          if (result.status === 'fulfilled') {
            const { userId, positions, success } = result.value
            if (success && positions.length > 0) {
              allSmartPositions.push(...positions)
            }
            if (success) {
              processedUserIds.add(userId)
            }
          }
        }

        // 批次间添加小延迟，避免限流
        if (i + CONCURRENT_LIMIT < smartUsers.length) {
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      }
    }

    const savedCount = smartMoneyPositionRepository.batchUpsert(allSmartPositions)
    checkpoint()

    const duration = Date.now() - startTime
    const markets = configs.map(c => c.market)
    console.log(`[MONITOR] 采集完成: ${markets.join(',')} ${totalEventsCount}场, ${processedUserIds.size}用户, ${savedCount}条持仓, ${duration}ms`)

    return {
      eventsCount: totalEventsCount,
      usersCount: processedUserIds.size,
      positionsCount: savedCount,
      duration,
      markets
    }
  }
}

export const smartMoneyService = new SmartMoneyService()
