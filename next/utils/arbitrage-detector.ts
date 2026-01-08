/**
 * 套利账号检测工具
 * 
 * 核心逻辑：
 * 1. 活跃持仓数：>= 200 开始怀疑
 * 2. 持仓比例：总持仓数 / 参与事件数 >= 1.5 开始怀疑
 * 
 * 套利特征：
 * - 同一事件多次下注（双边下注、对冲）
 * - 大量活跃持仓（机器人批量操作）
 */

export interface ArbitrageDetectionResult {
  arbitrage_level: 'EXTREME' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NORMAL'
  arbitrage_score: number
  arbitrage_reason: string
  is_arbitrage: boolean
}

export interface TraderDashboardData {
  active_positions: number
  total_positions: number
  event_ct: number
  overall_gain?: number
}

/**
 * 检测套利账号
 * @param traderId 交易员钱包地址
 * @returns 套利检测结果
 */
export async function detectArbitrage(traderId: string): Promise<ArbitrageDetectionResult> {
  const POSITIONS_PAGE_SIZE = 500
  const MAX_POSITIONS_LIMIT = 10000
  const url = 'https://data-api.polymarket.com/positions'

  let activePositions = 0
  const arbitrageReasons: string[] = []

  try {
    const allPositions = []
    let offset = 0

    while (true) {
      const params = {
        user: traderId,
        limit: String(POSITIONS_PAGE_SIZE),
        offset: String(offset),
      }

      const queryString = new URLSearchParams(params).toString()
      const fullUrl = `${url}?${queryString}`
      const response = await fetch(fullUrl, { signal: AbortSignal.timeout(30000) })
      const data = await response.json()

      let positions = []
      if (Array.isArray(data)) {
        positions = data
      } else if (typeof data === 'object' && data !== null) {
        positions = data.positions || []
      }

      if (!positions || positions.length === 0) {
        break
      }

      allPositions.push(...positions)

      if (positions.length < POSITIONS_PAGE_SIZE) {
        break
      }

      offset += POSITIONS_PAGE_SIZE

      if (allPositions.length >= MAX_POSITIONS_LIMIT) {
        break
      }
    }

    const validPositions = allPositions.filter((position: any) => position.currentValue !== 0)
    activePositions = validPositions.length

    arbitrageReasons.push(`活跃持仓${activePositions}`)

  } catch (error: any) {
    console.error(`[ArbitrageDetector] 获取持仓失败: ${error?.message}`)
    arbitrageReasons.push('API请求失败')
  }

  let arbitrageScore = 0
  let arbitrageLevel: 'EXTREME' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NORMAL'

  if (activePositions > 80) {
    arbitrageLevel = 'HIGH'
    arbitrageScore = 60
  } else if (activePositions > 40) {
    arbitrageLevel = 'LOW'
    arbitrageScore = 20
  } else {
    arbitrageLevel = 'NORMAL'
    arbitrageScore = 0
  }

  const arbitrageReason = arbitrageReasons.join('; ')
  const isArbitrage = arbitrageLevel !== 'NORMAL'

  return {
    arbitrage_level: arbitrageLevel,
    arbitrage_score: arbitrageScore,
    arbitrage_reason: arbitrageReason,
    is_arbitrage: isArbitrage
  }
}

/**
 * 获取套利等级的中文标签
 */
export function getArbitrageLevelLabel(level: string): string {
  const labels: Record<string, string> = {
    'EXTREME': '🔥 极高套利',
    'HIGH': '🎯 高套利',
    'MEDIUM': '⚠️ 中等套利',
    'LOW': '💡 低套利',
    'NORMAL': '✅ 普通用户'
  }
  return labels[level] || '未知'
}

/**
 * 判断是否应该过滤该用户（不参与 Smart Score 评分）
 * 
 * 规则：EXTREME 和 HIGH 级别的套利账号不参与评分
 */
export function shouldFilterArbitrage(level: string): boolean {
  return level === 'EXTREME' || level === 'HIGH'
}
