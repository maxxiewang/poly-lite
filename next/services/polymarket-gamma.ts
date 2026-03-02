/**
 * Polymarket 官方 Gamma API 服务
 * 用于调用 https://gamma-api.polymarket.com
 * 
 * 速率限制: 100 requests / 10s
 */

import axios from 'axios'

// 仅在本地开发环境且设置了代理时才使用 axios
const isDev = process.env.NODE_ENV === 'development'
const hasProxy = !!(process.env.http_proxy || process.env.https_proxy)
const useProxy = isDev && hasProxy

async function fetchWithProxy(url: string, options: RequestInit = {}): Promise<Response> {
  if (useProxy) {
    const response = await axios.get(url, {
      responseType: 'text',
      headers: options.headers as Record<string, string>,
    })
    return new Response(response.data, {
      status: response.status,
      statusText: response.statusText,
      headers: new Headers(response.headers as Record<string, string>),
    })
  }
  return fetch(url, options)
}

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
      const response = await fetchWithProxy(url, {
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
   * 按 tag_id 获取比赛列表（分页拉取）
   * @param tagId 标签ID (64=Esports, 864=Tennis, 745=NBA)
   * @param options 可选参数
   *   - end_date_min: 市场关闭时间最小值 (UTC ISO 格式)，默认当前时间-12小时
   *   - end_date_max: 市场关闭时间最大值 (UTC ISO 格式)，默认当前时间+12小时
   *   - volumeMin: 最小交易量，默认 5000
   * @returns GammaEvent[]
   */
  async getEventsByTag(
    tagId: number,
    options?: {
      end_date_min?: string
      end_date_max?: string
      volumeMin?: number
    }
  ): Promise<GammaEvent[]> {
    const now = new Date()
    const HOURS_12 = 12 * 60 * 60 * 1000
    const HOURS_24 = 24 * 60 * 60 * 1000
    const end_date_min = options?.end_date_min ?? new Date(now.getTime() - HOURS_12).toISOString()
    const end_date_max = options?.end_date_max ?? new Date(now.getTime() + HOURS_24).toISOString()
    const volumeMin = options?.volumeMin ?? 5000

    const allEvents: GammaEvent[] = []
    const limit = 100
    let offset = 0
    while (true) {
      await this.waitForRateLimit()
      const params = new URLSearchParams({
        tag_id: String(tagId),
        limit: String(limit),
        offset: String(offset),
        active: 'true',
        closed: 'false',
        end_date_min: end_date_min,
        end_date_max: end_date_max,
        volume_min: String(volumeMin),
      })
      const url = `${this.baseURL}/events?${params.toString()}`
      try {
        const response = await fetchWithProxy(url, {
          headers: { 'Accept': 'application/json' },
        })
        if (!response.ok) {
          console.error(`[Gamma] HTTP ${response.status}`)
          break
        }
        const batch = await response.json() as GammaEvent[]
        if (batch.length === 0) break
        allEvents.push(...batch)
        offset += limit
        if (batch.length < limit) break
      } catch (error) {
        console.error('[Gamma] 请求失败:', error)
        break
      }
    }
    return allEvents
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
