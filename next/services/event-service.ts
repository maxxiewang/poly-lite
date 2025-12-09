import apiClient from './api-client'
import type { Event, EventListResponse, SyncEventsResponse, EventPositionsResponse } from '@/types/event'

export const eventService = {
  /**
   * 获取赛事列表（从数据库查询全部，前端做筛选）
   */
  async getEvents(): Promise<EventListResponse> {
    return apiClient.get('/events/')
  },

  /**
   * 同步赛事数据
   */
  async syncEvents(eventType: string = 'endingSoon', minVolume: number = 10000): Promise<SyncEventsResponse> {
    return apiClient.post('/events/sync', null, {
      params: {
        event_type: eventType,
        min_volume: minVolume,
      },
    })
  },

  /**
   * 获取赛事详情
   */
  async getEventById(eventId: string): Promise<Event> {
    return apiClient.get(`/events/${eventId}`)
  },

  /**
   * 获取赛事持仓信息
   */
  async getEventPositions(eventId: string, limit: number = 50): Promise<EventPositionsResponse> {
    return apiClient.get(`/events/${eventId}/positions`, {
      params: { limit },
    })
  },

  /**
   * 同步赛事持仓
   */
  async syncEventPositions(eventId: string) {
    return apiClient.post(`/events/${eventId}/sync-positions`)
  },

  /**
   * 采集TOP持仓者（超时5分钟）
   */
  async collectTopHolders(eventId: string, limit: number = 20) {
    return apiClient.post(`/events/${eventId}/collect-top-holders`, null, {
      params: { limit },
      timeout: 300000, // 5分钟
    })
  },
}
