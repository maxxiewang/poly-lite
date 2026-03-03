import { getDirection } from '@/utils/direction-parser'

export interface DirectionInfo {
  direction: string
  marketType: 'Moneyline' | 'Total' | 'Spread' | 'Unknown'
  rawQuestion: string
}

export interface DirectionStats {
  directions: Map<string, number>
  total: number
  marketType: 'Moneyline' | 'Total' | 'Spread' | 'Mixed'
}

export interface ConsensusResult {
  dominantDirection: string | null
  consensusRatio: number
  count: number
}

export function parseDirection(question: string, eventTitle: string): DirectionInfo {
  const direction = getDirection(question, eventTitle)
  const marketType = detectMarketType(question, direction)
  return {
    direction,
    marketType,
    rawQuestion: question,
  }
}

export function detectMarketType(question: string, direction: string): 'Moneyline' | 'Total' | 'Spread' | 'Unknown' {
  const lowerQ = question.toLowerCase()
  const lowerD = direction.toLowerCase()

  if (lowerD.startsWith('over') || lowerD.startsWith('under')) {
    return 'Total'
  }

  if (lowerQ.includes('spread') || lowerQ.includes('cover') || /\s*[+-]\d+(\.\d+)?\s/.test(question)) {
    return 'Spread'
  }

  if (lowerD !== 'n/a' && !lowerD.startsWith('over') && !lowerD.startsWith('under')) {
    return 'Moneyline'
  }

  return 'Unknown'
}

export function calculateDirectionStats(
  directions: string[],
  eventTitle: string
): DirectionStats {
  const directionMap = new Map<string, number>()
  const marketTypes = new Set<'Moneyline' | 'Total' | 'Spread'>()

  for (const question of directions) {
    const { direction, marketType } = parseDirection(question, eventTitle)
    const count = directionMap.get(direction) || 0
    directionMap.set(direction, count + 1)
    if (marketType !== 'Unknown') {
      marketTypes.add(marketType)
    }
  }

  const total = directions.length
  let marketType: 'Moneyline' | 'Total' | 'Spread' | 'Mixed' = 'Mixed'
  if (marketTypes.size === 1) {
    const firstType = marketTypes.values().next().value
    if (firstType) {
      marketType = firstType
    }
  }

  return {
    directions: directionMap,
    total,
    marketType,
  }
}

export function calculateConsensus(stats: DirectionStats): ConsensusResult {
  if (stats.total === 0) {
    return {
      dominantDirection: null,
      consensusRatio: 0,
      count: 0,
    }
  }

  let maxDirection: string | null = null
  let maxCount = 0

  stats.directions.forEach((count, direction) => {
    if (count > maxCount) {
      maxCount = count
      maxDirection = direction
    }
  })

  const consensusRatio = maxCount / stats.total

  return {
    dominantDirection: maxDirection,
    consensusRatio,
    count: maxCount,
  }
}

export function normalizeDirection(direction: string): string {
  return direction.trim().toLowerCase()
}

export function areDirectionsSame(dir1: string, dir2: string): boolean {
  const norm1 = normalizeDirection(dir1)
  const norm2 = normalizeDirection(dir2)

  if (norm1 === norm2) return true

  if (norm1.includes('yes') && norm2.includes('no')) return false
  if (norm1.includes('no') && norm2.includes('yes')) return false

  if (norm1.startsWith('over') && norm2.startsWith('under')) return false
  if (norm1.startsWith('under') && norm2.startsWith('over')) return false

  return false
}

export function groupDirectionsByMarketType(
  directions: string[],
  eventTitle: string
): Map<'Moneyline' | 'Total' | 'Spread', string[]> {
  const groups = new Map<'Moneyline' | 'Total' | 'Spread', string[]>([
    ['Moneyline', []],
    ['Total', []],
    ['Spread', []],
  ])

  for (const question of directions) {
    const { marketType, direction } = parseDirection(question, eventTitle)
    if (marketType !== 'Unknown') {
      groups.get(marketType)!.push(direction)
    }
  }

  return groups
}
