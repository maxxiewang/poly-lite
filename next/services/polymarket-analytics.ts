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
      await new Promise(resolve => setTimeout(resolve, this.minInterval - elapsed))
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

        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), 50000) // 30秒超时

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
        return events
      } catch (error: any) {
        lastError = error
        if (attempt < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, attempt * 2000))
        }
      }
    }

    console.error(`[API] getHomeEvents failed: ${lastError?.message}`)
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

    const maxRetries = 3
    let lastError: any = null

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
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

        let positions: PolymarketPosition[] = []
        if (Array.isArray(data)) {
          positions = data
        } else if (data && typeof data === 'object') {
          if (data.data) {
            positions = data.data
          } else if (data.positions) {
            positions = data.positions
          } else {
            console.warn('[API] 未知数据结构:', Object.keys(data))
          }
        }

        return positions
      } catch (error: any) {
        lastError = error
        if (attempt < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, attempt * 2000))
        }
      }
    }

    const shortId = eventId.slice(0, 10)
    const traderInfo = trader ? `, trader=${trader.slice(0, 8)}` : ''
    console.error(`[API] 获取持仓失败: eventId=${shortId}...${traderInfo}, error=${lastError?.message}`)
    return []
  }

  /**
   * 获取交易员的仪表盘数据
   */
  async getTraderDashboard(trader: string): Promise<TraderDashboard | null> {
    await this.waitIfNeeded()
    const url = `${this.baseURL}/traders-dashboard`
    const payload = { trader_id: trader }
    const startTime = Date.now()
    const shortId = trader.slice(0, 10)
    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 50000) // 30秒超时
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          'Accept': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      clearTimeout(timeoutId)
      const duration = Date.now() - startTime
      if (!response.ok) {
        console.error(`[API:Dashboard:${shortId}] HTTP ${response.status} (${duration}ms)`)
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }
      const result = await response.json()
      if (result && result.data && Array.isArray(result.data) && result.data.length > 0) {
        console.log(`[API:Dashboard:${shortId}] OK (${duration}ms)`)
        return result.data[0]
      }
      console.log(`[API:Dashboard:${shortId}] 无数据 (${duration}ms)`)
      return null
    } catch (error: any) {
      const duration = Date.now() - startTime
      const errName = error?.name || 'Error'
      const errMsg = error?.message || String(error)
      console.error(`[API:Dashboard:${shortId}] ${errName}: ${errMsg} (${duration}ms)`)
      throw error // 向上抛出，让调用方处理
    }
  }

  /**
   * 获取交易员的所有持仓
   */
  async getTraderPositions(trader: string): Promise<PolymarketPosition[]> {
    await this.waitIfNeeded()
    const url = `${this.baseURL}/traders-positions`
    const payload = { trader_id: trader }
    const startTime = Date.now()
    const shortId = trader.slice(0, 10)
    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 50000) // 30秒超时
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          'Accept': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      clearTimeout(timeoutId)
      const duration = Date.now() - startTime
      if (!response.ok) {
        console.error(`[API:Positions:${shortId}] HTTP ${response.status} (${duration}ms)`)
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }
      const data = await response.json()
      const positions = data.data || []
      console.log(`[API:Positions:${shortId}] OK: ${positions.length} 条 (${duration}ms)`)
      return positions
    } catch (error: any) {
      const duration = Date.now() - startTime
      const errName = error?.name || 'Error'
      const errMsg = error?.message || String(error)
      console.error(`[API:Positions:${shortId}] ${errName}: ${errMsg} (${duration}ms)`)
      throw error // 向上抛出
    }
  }
}

// 导出单例
export const polymarketAnalytics = new PolymarketAnalyticsService()
export type { PolymarketEvent, PolymarketPosition, TraderDashboard }
