import type { SmartMoneySignal, BigPlayerSentiment, TopValidation } from '../schemas'
import { calculateDirectionStats, calculateConsensus, areDirectionsSame, parseDirection, groupDirectionsByMarketType } from './direction-analyzer'

export interface SmartMoneyPosition {
  trader_id: string
  direction: string
  current_value: number
  smart_score: number
}

export interface BigPlayerPosition {
  trader_id: string
  direction: string
  current_value: number
  smart_score: number | null
}

export function calculateSmartMoneySignal(
  positions: SmartMoneyPosition[],
  eventTitle: string
): SmartMoneySignal {
  if (positions.length === 0) {
    return {
      hasSignal: false,
      signalStrength: 'none',
      dominantDirection: null,
      consensusRatio: 0,
      count: 0,
      marketType: 'Mixed',
    }
  }

  const directions = positions.map(p => p.direction)

  const marketGroups = groupDirectionsByMarketType(directions, eventTitle)

  let bestSignal: SmartMoneySignal = {
    hasSignal: false,
    signalStrength: 'none',
    dominantDirection: null,
    consensusRatio: 0,
    count: 0,
    marketType: 'Mixed',
  }

  Array.from(marketGroups.entries()).forEach(([marketType, marketDirections]) => {
    if (marketDirections.length === 0) return

    const stats = calculateDirectionStats(marketDirections, eventTitle)
    const consensus = calculateConsensus(stats)

    if (consensus.consensusRatio > bestSignal.consensusRatio) {
      let signalStrength: 'strong' | 'medium' | 'weak' | 'none'
      if (consensus.consensusRatio >= 0.7) {
        signalStrength = 'strong'
      } else if (consensus.consensusRatio >= 0.5) {
        signalStrength = 'medium'
      } else {
        signalStrength = 'weak'
      }

      bestSignal = {
        hasSignal: true,
        signalStrength,
        dominantDirection: consensus.dominantDirection,
        consensusRatio: consensus.consensusRatio,
        count: consensus.count,
        marketType,
      }
    }
  })

  return bestSignal
}

export function calculateBigPlayerSentiment(
  positions: BigPlayerPosition[],
  eventTitle: string,
  topN: number = 10
): BigPlayerSentiment {
  if (positions.length === 0) {
    return {
      hasSentiment: false,
      dominantDirection: null,
      consensusRatio: 0,
      count: 0,
      marketType: 'Mixed',
      top10: [],
    }
  }

  const topNPositions = positions.slice(0, Math.min(topN, positions.length))
  const directions = topNPositions.map(p => p.direction)

  const marketGroups = groupDirectionsByMarketType(directions, eventTitle)

  let bestSentiment: BigPlayerSentiment = {
    hasSentiment: false,
    dominantDirection: null,
    consensusRatio: 0,
    count: 0,
    marketType: 'Mixed',
    top10: topNPositions.map((p, idx) => ({
      rank: idx + 1,
      trader_name: p.trader_id.slice(0, 8),
      direction: p.direction,
      invested_usd: 0,
      current_value: p.current_value,
      roi: 0,
      smart_score: p.smart_score,
      smart_level: null,
    })),
  }

  Array.from(marketGroups.entries()).forEach(([marketType, marketDirections]) => {
    if (marketDirections.length === 0) return

    const stats = calculateDirectionStats(marketDirections, eventTitle)
    const consensus = calculateConsensus(stats)

    if (consensus.consensusRatio > bestSentiment.consensusRatio) {
      const hasSentiment = consensus.consensusRatio >= 0.6

      bestSentiment = {
        hasSentiment,
        dominantDirection: consensus.dominantDirection,
        consensusRatio: consensus.consensusRatio,
        count: consensus.count,
        marketType,
        top10: topNPositions.map((p, idx) => ({
          rank: idx + 1,
          trader_name: p.trader_id.slice(0, 8),
          direction: p.direction,
          invested_usd: 0,
          current_value: p.current_value,
          roi: 0,
          smart_score: p.smart_score,
          smart_level: null,
        })),
      }
    }
  })

  return bestSentiment
}

export function calculateTopValidation(
  top3Positions: BigPlayerPosition[],
  targetDirection: string | null,
  eventTitle: string
): TopValidation {
  if (!targetDirection || top3Positions.length === 0) {
    return {
      hasValidation: false,
      consistentCount: 0,
      direction: null,
    }
  }

  let consistentCount = 0
  for (const pos of top3Positions) {
    const { direction } = parseDirection(pos.direction, eventTitle)
    if (areDirectionsSame(direction, targetDirection)) {
      consistentCount++
    }
  }

  return {
    hasValidation: consistentCount >= 1,
    consistentCount,
    direction: targetDirection,
  }
}

export function calculateOverallConfidence(
  smartMoneySignal: SmartMoneySignal,
  bigPlayerSentiment: BigPlayerSentiment,
  topValidation: TopValidation
): number {
  let baseScore = 0

  if (smartMoneySignal.signalStrength === 'strong') {
    baseScore = 80
  } else if (smartMoneySignal.signalStrength === 'medium') {
    baseScore = 70
  } else if (smartMoneySignal.signalStrength === 'weak') {
    baseScore = 60
  } else {
    return 0
  }

  let bonus = 0
  bonus += (smartMoneySignal.consensusRatio - 0.5) * 50
  bonus += (bigPlayerSentiment.consensusRatio - 0.6) * 30
  bonus += topValidation.consistentCount * 5

  const confidence = Math.min(95, Math.max(60, baseScore + bonus))
  return Math.round(confidence)
}
