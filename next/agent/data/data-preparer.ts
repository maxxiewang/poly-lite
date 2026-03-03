import { positionRepository } from '@/database/repositories/position-repository'
import { smartMoneyPositionRepository } from '@/database/repositories/smart-money-position-repository'
import { calculateSmartMoneySignal, calculateBigPlayerSentiment, calculateTopValidation } from '../utils/consensus-calculator'
import type { CandidateEvent, EventAnalysisData } from '../schemas'

export async function prepareEventData(event: CandidateEvent): Promise<EventAnalysisData> {
  const smartMoneySignal = await prepareSmartMoneySignal(event)
  const bigPlayerSentiment = await prepareBigPlayerSentiment(event)
  const topValidation = await prepareTopValidation(event, smartMoneySignal.dominantDirection)

  return {
    event: {
      event_id: event.event_id,
      title: event.title,
      time: event.enddate,
      sport_type: event.sport_type || 'Unknown',
    },
    smartMoneySignal,
    bigPlayerSentiment,
    topValidation,
  }
}

async function prepareSmartMoneySignal(event: CandidateEvent) {
  const positions = smartMoneyPositionRepository.getByEventId(event.event_id)
  const smartMoneyPositions = positions.map(p => ({
    trader_id: p.trader_id,
    direction: p.title && p.outcome ? `${p.title} (${p.outcome})` : (p.outcome || p.title || 'N/A'),
    current_value: p.current_value || 0,
    smart_score: p.smart_score ?? 0,
  }))

  return calculateSmartMoneySignal(smartMoneyPositions, event.title)
}

async function prepareBigPlayerSentiment(event: CandidateEvent) {
  const positions = positionRepository.getEventPositions(event.event_id, 'current_value', 50)
  const filtered = positions.filter(p => {
    const level = p.arbitrage_level
    const intensity = p.arbitrage_intensity
    if (level && (level === 'EXTREME' || level === 'HIGH')) {
      return false
    }
    if (intensity === 30) {
      return false
    }
    return true
  })

  const bigPlayerPositions = filtered.map(p => ({
    trader_id: p.trader_id,
    direction: p.question || 'N/A',
    current_value: p.current_value,
    smart_score: p.smart_score ?? null,
  }))

  return calculateBigPlayerSentiment(bigPlayerPositions, event.title, 10)
}

async function prepareTopValidation(event: CandidateEvent, targetDirection: string | null) {
  const positions = positionRepository.getEventPositions(event.event_id, 'current_value', 50)
  const filtered = positions.filter(p => {
    const level = p.arbitrage_level
    const intensity = p.arbitrage_intensity
    if (level && (level === 'EXTREME' || level === 'HIGH')) {
      return false
    }
    if (intensity === 30) {
      return false
    }
    return true
  })

  const top3Positions = filtered.slice(0, 3).map(p => ({
    trader_id: p.trader_id,
    direction: p.question || 'N/A',
    current_value: p.current_value,
    smart_score: p.smart_score ?? null,
  }))

  return calculateTopValidation(top3Positions, targetDirection, event.title)
}
