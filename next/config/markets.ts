/**
 * 市场配置 - 统一管理所有市场的识别规则、显示名称等
 * 修改此文件即可同步更新所有涉及市场的地方
 */

export interface MarketConfig {
  id: string           // 市场标识
  name: string         // 显示名称
  tags: string[]       // 匹配的 tags（任一匹配即可）
  priority: number     // 匹配优先级（越小越优先）
  emoji: string        // 图标
  color: string        // 标签颜色 class
}

// 市场配置列表
export const MARKETS: MarketConfig[] = [
  { id: 'Soccer', name: 'Soccer', tags: ['Soccer', 'Football'], priority: 20, emoji: '⚽', color: 'bg-green-100 text-green-700' },
  { id: 'NHL', name: 'NHL', tags: ['NHL'], priority: 10, emoji: '🏒', color: 'bg-blue-100 text-blue-700' },
  { id: 'NBA', name: 'NBA', tags: ['NBA'], priority: 10, emoji: '🏀', color: 'bg-purple-100 text-purple-700' },
  { id: 'NFL', name: 'NFL', tags: ['NFL'], priority: 10, emoji: '🏈', color: 'bg-orange-100 text-orange-700' },
  { id: 'Esports', name: 'Esports', tags: ['Esports', 'Gaming'], priority: 10, emoji: '🎮', color: 'bg-indigo-100 text-indigo-700' },
  { id: 'Tennis', name: 'Tennis', tags: ['Tennis'], priority: 10, emoji: '🎾', color: 'bg-yellow-100 text-yellow-700' },
  { id: 'CFB', name: 'CFB', tags: ['CFB'], priority: 10, emoji: '🏈', color: 'bg-amber-100 text-amber-700' },
  { id: 'NCAAB', name: 'NCAAB', tags: ['NCAA Basketball', 'NCAAB'], priority: 5, emoji: '🏀', color: 'bg-violet-100 text-violet-700' },
  { id: 'MLB', name: 'MLB', tags: ['MLB'], priority: 10, emoji: '⚾', color: 'bg-red-100 text-red-700' },
  { id: 'MMA', name: 'MMA', tags: ['MMA', 'UFC'], priority: 10, emoji: '🥊', color: 'bg-rose-100 text-rose-700' },
  { id: 'Boxing', name: 'Boxing', tags: ['Boxing'], priority: 10, emoji: '🥊', color: 'bg-rose-100 text-rose-700' },
  // { id: 'Golf', name: 'Golf', tags: ['Golf'], priority: 10, emoji: '⛳', color: 'bg-emerald-100 text-emerald-700' },
  { id: 'F1', name: 'F1', tags: ['F1', 'Formula 1'], priority: 10, emoji: '🏎️', color: 'bg-red-100 text-red-700' },
]

// 按优先级排序
const sortedMarkets = [...MARKETS].sort((a, b) => a.priority - b.priority)

/**
 * 从 tags 识别市场
 */
export function identifyMarket(tags: string | null | undefined): string {
  if (!tags) return 'Other'
  for (const market of sortedMarkets) {
    if (market.tags.some(tag => tags.includes(tag))) {
      return market.id
    }
  }
  return 'Other'
}

/**
 * 获取市场显示名称
 */
export function getMarketName(marketId: string): string {
  const market = MARKETS.find(m => m.id === marketId)
  return market?.name || marketId
}

/**
 * 获取所有市场 ID 列表（用于下拉框等）
 */
export function getMarketIds(): string[] {
  return MARKETS.map(m => m.id)
}

/**
 * 获取市场选项列表（用于下拉框）
 */
export function getMarketOptions(): { value: string; label: string }[] {
  return MARKETS.map(m => ({ value: m.id, label: m.name }))
}

/**
 * 获取市场配置
 */
export function getMarketConfig(marketId: string): MarketConfig | undefined {
  return MARKETS.find(m => m.id === marketId)
}

/**
 * 获取市场颜色 class
 */
export function getMarketColor(marketId: string): string {
  return getMarketConfig(marketId)?.color || 'bg-gray-100 text-gray-700'
}

/**
 * 获取市场 emoji
 */
export function getMarketEmoji(marketId: string): string {
  return getMarketConfig(marketId)?.emoji || '🏅'
}
