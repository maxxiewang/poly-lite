/**
 * Polymarket Analytics API 服务
 * 用于调用 https://polymarketanalytics.com/api
 */

interface PolymarketEvent {
  event_id: string
  title: string
  enddate: string
  icon?: string
  tags: string
  volume: number
}

interface PolymarketPosition {
  trader_id: string
  trader_name?: string
  trader_tags?: string
  event_id?: string
  event_title?: string
  question: string
  tags?: string
  current_shares: number
  current_value: number
  invested_usd: number
  unrealized_gain_usd: number
  realized_gain_usd: number
  overall_gain_usd: number
  created_at?: string
  updated_at?: string
}

interface TraderDashboard {
  trader_id: string
  trader_name?: string
  active_positions?: number
  total_positions?: number
  event_ct?: number
  total_volume: number
  total_markets: number
  win_rate: number
  total_pnl: number
  // ... 其他字段
}

class PolymarketAnalyticsService {
  private baseURL = 'https://polymarketanalytics.com/api'
  private lastRequestTime = 0
  private minInterval = 100 // 最小请求间隔（毫秒）

  /**
   * 礼貌访问：确保请求间隔
   */
  private async waitIfNeeded() {
    const now = Date.now()
    const elapsed = now - this.lastRequestTime
    if (elapsed < this.minInterval) {
      const waitTime = this.minInterval - elapsed
      console.log(`⏳ 等待 ${waitTime}ms（礼貌访问）`)
      await new Promise(resolve => setTimeout(resolve, waitTime))
    }
    this.lastRequestTime = Date.now()
  }

  /**
   * 获取首页事件列表
   */
  async getHomeEvents(eventType: string = 'endingSoon'): Promise<PolymarketEvent[]> {
    await this.waitIfNeeded()

    const url = `${this.baseURL}/home-events?type=${eventType}`

    // 重试配置
    const maxRetries = 3
    let lastError: any = null

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`🌐 请求外部 API (尝试 ${attempt}/${maxRetries}): ${url}`)

        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), 30000) // 30秒超时

        const response = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Accept': 'application/json',
          },
          signal: controller.signal,
        })

        clearTimeout(timeoutId)

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`)
        }

        const events = await response.json()
        console.log(`✅ 获取到 ${events.length} 个事件`)

        return events
      } catch (error: any) {
        lastError = error
        console.error(`❌ 获取事件失败 (尝试 ${attempt}/${maxRetries}):`, error.message)

        // 如果不是最后一次尝试，等待后重试
        if (attempt < maxRetries) {
          const waitTime = attempt * 2000 // 递增等待时间: 2s, 4s
          console.log(`⏳ 等待 ${waitTime}ms 后重试...`)
          await new Promise(resolve => setTimeout(resolve, waitTime))
        }
      }
    }

    // 所有重试都失败
    console.error(`❌ 所有重试都失败，返回空数组`)
    return []
  }

  /**
   * 筛选体育比赛
   * 
   * 规则:
   * 1. tags 包含 "Sports" 或 "Games"（有一个即可）
   * 2. volume > minVolume
   */
  filterSportsEvents(events: PolymarketEvent[], minVolume: number = 10000): PolymarketEvent[] {
    const filtered = events.filter(event => {
      const tags = event.tags || ''
      const volume = event.volume || 0

      // 检查 tags（有 Sports 或 Games 即可）
      const isSportsOrGames = tags.includes('Sports') || tags.includes('Games')

      // 检查 volume
      const hasEnoughVolume = volume > minVolume

      return isSportsOrGames && hasEnoughVolume
    })

    console.log(`📊 筛选结果: ${filtered.length}/${events.length} 个体育比赛（volume > ${minVolume}）`)

    return filtered
  }

  /**
   * 获取比赛的持仓信息
   */
  async getEventPositions(eventId: string, trader?: string): Promise<PolymarketPosition[]> {
    await this.waitIfNeeded()

    const url = `${this.baseURL}/markets-positions`
    const payload = {
      event_id: eventId,
      trader: trader || undefined
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          'Accept': 'application/json',
        },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }

      const data = await response.json()

      // 处理不同的返回格式
      let positions: PolymarketPosition[] = []
      if (Array.isArray(data)) {
        positions = data
      } else if (data && typeof data === 'object') {
        // 可能的键: 'data', 'positions', 'results'
        if (data.data) {
          positions = data.data
        } else if (data.positions) {
          positions = data.positions
        } else {
          console.warn('⚠️ 未知的数据结构:', Object.keys(data))
        }
      }

      console.log(`✅ 获取到 ${positions.length} 个持仓`)
      return positions
    } catch (error) {
      console.error('❌ 获取持仓失败:', error)
      return []
    }
  }

  /**
   * 获取交易员的仪表盘数据
   */
  async getTraderDashboard(trader: string): Promise<TraderDashboard | null> {
    await this.waitIfNeeded()

    const url = `${this.baseURL}/traders-dashboard`
    const payload = { trader_id: trader }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          'Accept': 'application/json',
        },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }

      const result = await response.json()

      // API 返回格式: {"data": [...], "success": true}
      if (result && result.data && Array.isArray(result.data) && result.data.length > 0) {
        const traderData = result.data[0]
        console.log(`✅ 获取到交易员 ${trader.substring(0, 10)}... 的数据`)
        return traderData
      }

      console.warn(`⚠️ 交易员 ${trader.substring(0, 10)}... 无数据`)
      return null
    } catch (error) {
      console.error('❌ 获取交易员数据失败:', error)
      return null
    }
  }

  /**
   * 获取交易员的所有持仓
   */
  async getTraderPositions(trader: string): Promise<PolymarketPosition[]> {
    await this.waitIfNeeded()

    const url = `${this.baseURL}/traders-positions`
    const payload = { trader_id: trader }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          'Accept': 'application/json',
        },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }

      const data = await response.json()
      const positions = data.data || []
      console.log(`✅ 获取到交易员 ${positions.length} 个持仓`)

      return positions
    } catch (error) {
      console.error('❌ 获取交易员持仓失败:', error)
      return []
    }
  }
}

// 导出单例
export const polymarketAnalytics = new PolymarketAnalyticsService()
export type { PolymarketEvent, PolymarketPosition, TraderDashboard }
