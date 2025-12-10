/**
 * Polymarket 官方 Gamma API 服务
 * 用于调用 https://gamma-api.polymarket.com
 * 
 * 速率限制: 100 requests / 10s
 */

export interface GammaEvent {
  id: string
  title: string
  slug: string
  description?: string
  startDate: string      // Event 创建时间
  creationDate: string
  endDate: string        // 市场关闭时间
  startTime?: string     // 真正的比赛开始时间（Esports 用这个）
  image?: string
  icon?: string
  tags?: Array<{ id: string; label: string; slug: string }>
  volume: number
  liquidity?: number
  active: boolean
  closed: boolean
}

class PolymarketGammaService {
  private baseURL = 'https://gamma-api.polymarket.com'

  // 速率限制：100 requests / 10s
  private requestQueue: number[] = []
  private readonly maxRequests = 100
  private readonly timeWindow = 10000 // 10秒

  /**
   * 滑动窗口速率限制
   * - 只在接近限制时才等待
   * - 自动清理过期记录
   */
  private async waitForRateLimit(): Promise<void> {
    const now = Date.now()

    // 清理 10 秒前的请求记录
    this.requestQueue = this.requestQueue.filter(
      time => now - time < this.timeWindow
    )

    if (this.requestQueue.length >= this.maxRequests - 5) {
      const oldestRequest = this.requestQueue[0]
      const waitTime = this.timeWindow - (now - oldestRequest) + 100
      await new Promise(resolve => setTimeout(resolve, waitTime))

      // 递归检查（等待后可能还需要继续等）
      return this.waitForRateLimit()
    }

    // 记录本次请求
    this.requestQueue.push(now)
  }

  /**
   * 获取单个事件详情
   */
  async getEventById(eventId: string): Promise<GammaEvent | null> {
    await this.waitForRateLimit()

    const url = `${this.baseURL}/events/${eventId}`

    try {
      const response = await fetch(url, {
        headers: { 'Accept': 'application/json' },
      })
      if (!response.ok) {
        if (response.status === 404) return null
        throw new Error(`HTTP ${response.status}`)
      }
      return await response.json() as GammaEvent
    } catch (error: any) {
      return null
    }
  }

  /**
   * 批量获取事件（并发控制）
   * 
   * @param eventIds 事件 ID 列表
   * @param concurrency 并发数（默认 5）
   * @returns Map<event_id, GammaEvent>
   */
  async batchGetEvents(
    eventIds: string[],
    concurrency: number = 5
  ): Promise<Map<string, GammaEvent>> {
    const results = new Map<string, GammaEvent>()

    if (eventIds.length === 0) {
      return results
    }

    for (let i = 0; i < eventIds.length; i += concurrency) {
      const batch = eventIds.slice(i, i + concurrency)
      const promises = batch.map(id => this.getEventById(id))
      const batchResults = await Promise.all(promises)
      batchResults.forEach((event, index) => {
        if (event) results.set(batch[index], event)
      })
    }
    return results
  }

  /**
   * 获取当前速率限制状态（用于调试）
   */
  getRateLimitStatus() {
    const now = Date.now()
    const recentRequests = this.requestQueue.filter(
      time => now - time < this.timeWindow
    )
    return {
      current: recentRequests.length,
      max: this.maxRequests,
      remaining: this.maxRequests - recentRequests.length,
      windowMs: this.timeWindow
    }
  }
}

// 导出单例
export const polymarketGamma = new PolymarketGammaService()
