export interface Event {
  event_id: string
  title: string
  enddate: string | null  // 原始 UTC 时间，用于逻辑判断
  enddate_display?: string | null  // 北京时间，用于前端展示
  icon: string | null
  tags: string
  volume: number
  sport_type: string | null
  last_sync_at: string | null  // 原始 UTC 时间
  last_sync_at_display?: string | null  // 北京时间展示
  sync_count: number
  hours_since_sync: number | null
  slug: string | null
  ai_recommended?: boolean  // 是否被 AI 推荐（Bark 推送）
  has_signals?: boolean  // 是否有持仓雷达
}

export interface EventListResponse {
  events: Event[]
  total: number
  filtered_count: number
}

export interface SyncEventsResponse {
  fetched: number
  filtered: number
  saved: number
  updated: number
  skipped: number
}

export interface EventPosition {
  trader_id: string
  trader_name: string | null
  trader_tags: string | null
  question: string
  current_shares: number
  current_value: number
  invested_usd: number
  unrealized_gain_usd: number
  realized_gain_usd: number
  overall_gain_usd: number
  
  // Smart Score (仅 Soccer)
  smart_score?: number | null
  smart_level?: string | null
  smart_label?: string | null
  
  // 套利标识
  arbitrage_level?: string | null
  arbitrage_score?: number | null
}

export interface EventPositionsResponse {
  positions: EventPosition[]
  total: number
  stats: {
    total_positions: number
    total_invested: number | null
    total_current_value: number | null
    total_pnl: number | null
    avg_roi: number | null
    unique_traders: number
  }
}
