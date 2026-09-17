// User-provided notes from 2026-09-17. These are hypotheses, not validated rules.
export const cityExperience: Record<number, { score: number; note: string }> = {
  3: { score: 5, note: '' },
  49: { score: 5, note: '' },
  50: { score: 4, note: '11点之后都还可，但要观察' },
  51: { score: 4, note: '2点那一报很关键' },
  8: { score: 3, note: '四点之后比想像中稳定' },
  9: { score: 3, note: '这个还是要观察，因为有换过规则，不确定' },
  5: { score: 2, note: '早盘75+高水有机会，估计是阴雨天那种吧' },
  6: { score: 2, note: '早盘高水，或是四点之后' },
  1: { score: 1, note: '1点20到2点半之前有一点小机会？但是后面太差了' },
  2: { score: 1, note: '1点到2点半之间有小机会' },
  4: { score: 1, note: '三点半之后可能会好点，但利润率估计非常低' },
  11: { score: 1, note: '三点之后的70，但利润率低' },
  13: { score: 1, note: '3点半之后么，可能吧' },
  39: { score: 0, note: '操作空间小' },
  7: { score: 0, note: '稀稀拉拉，算了' },
}

export function experienceFor(cityId: number) {
  const experience = cityExperience[cityId]
  return {
    status: experience ? 'user_hypothesis' : 'not_provided',
    score: experience?.score ?? null,
    note: experience?.note ?? null,
    source: experience ? 'User-provided city ranking, 2026-09-17' : null,
    timeInterpretation: '原文保留；经验中的时区及下午时间含义尚未确认，不自动转成交易规则。',
    isValidatedTradingRule: false,
  }
}
