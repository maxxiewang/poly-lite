import { experienceFor as configuredExperienceFor } from '../app/weather/cities'

export function experienceFor(cityId: number) {
  const experience = configuredExperienceFor(cityId)
  const isRated = experience.score !== null
  return {
    status: isRated ? 'user_hypothesis' : 'not_provided',
    score: experience.score,
    note: experience.note,
    source: isRated ? 'User-assigned tiers from 47-city upward-rate rank sums, 2026-10-28; original notes, 2026-09-18' : null,
    timeInterpretation: '原文保留；经验中的时区及下午时间含义尚未确认，不自动转成交易规则。',
    isValidatedTradingRule: false,
  }
}
